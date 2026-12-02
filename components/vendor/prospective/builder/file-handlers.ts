import { toast } from "sonner"
import {
  ITEM_NUMBER_ALIASES,
  DESCRIPTION_ALIASES,
  UNIT_PRICE_ALIASES,
  CATEGORY_ALIASES,
} from "@/lib/utils/parse-pricing-file"
import {
  norm,
  overrideIndex,
  type ResolvedMapping,
  type UploadFieldSpec,
} from "@/components/shared/uploads/field-spec"
import { normalizeSku } from "@/lib/contracts/normalize-sku"
import type { NewProposalState, ProposalProduct, FileUploadProgressState, TermSuggestionsState } from "./types"
import { roundToCents } from "@/lib/money/round"

function findExact(normHeaders: string[], aliases: string[]): number {
  for (const alias of aliases) {
    const idx = normHeaders.indexOf(norm(alias))
    if (idx >= 0) return idx
  }
  return -1
}

function findContains(normHeaders: string[], needles: string[]): number {
  const normNeedles = needles.map(norm)
  return normHeaders.findIndex((h) => normNeedles.some((n) => h.includes(n)))
}

const NAME_ALIASES = [...DESCRIPTION_ALIASES, "product_name", "name", "product"]
const QTY_ALIASES = ["quantity", "qty", "volume", "units", "quantity_ordered"]
const COST_BASIS_ALIASES = ["cost_basis", "cog", "cost_of_goods", "vendor_cost"]
const CURRENT_PRICE_ALIASES = [
  "current_price",
  "current price",
  "current unit price",
  "current cost",
  "today's price",
  "existing price",
]

function findCategoryIdx(normHeaders: string[]): number {
  const exact = findExact(normHeaders, CATEGORY_ALIASES)
  if (exact >= 0) return exact
  return findContains(normHeaders, ["category", "type", "class"])
}

export const BUILDER_PRICING_UPLOAD_SPECS: UploadFieldSpec[] = [
  { key: "name", label: "Product name", aliases: NAME_ALIASES, kind: "text" },
  { key: "ref", label: "Reference number", aliases: ITEM_NUMBER_ALIASES, kind: "text" },
  {
    key: "currentPrice",
    label: "Current price (what the facility pays today)",
    aliases: CURRENT_PRICE_ALIASES,
    kind: "number",
  },
  {
    key: "price",
    label: "Proposed price",
    aliases: ["proposed_price", "proposedprice", ...UNIT_PRICE_ALIASES],
    contains: ["price"],
    kind: "number",
  },
  { key: "qty", label: "Quantity", aliases: QTY_ALIASES, kind: "number" },
  { key: "costBasis", label: "Cost basis", aliases: COST_BASIS_ALIASES, kind: "number" },
  {
    key: "category",
    label: "Category",
    aliases: CATEGORY_ALIASES,
    contains: ["category", "type", "class"],
    kind: "text",
  },
]

export function validateBuilderPricingMapping(
  mapping: ResolvedMapping,
): string | null {
  if (mapping.name === null && mapping.ref === null) {
    return "Map either Product name or Reference number — at least one is required."
  }
  return null
}

export const BUILDER_USAGE_UPLOAD_SPECS: UploadFieldSpec[] = [
  {
    key: "name",
    label: "Product name",
    aliases: NAME_ALIASES,
    contains: ["productname", "description"],
    required: true,
    kind: "text",
  },
  {
    key: "ref",
    label: "Reference number",
    aliases: ITEM_NUMBER_ALIASES,
    contains: ["ref", "sku", "itemnumber", "partnumber"],
    kind: "text",
  },
  {
    key: "date",
    label: "Transaction date",
    aliases: [],
    contains: ["date", "ordered"],
    kind: "date",
  },
  {
    key: "qty",
    label: "Quantity",
    aliases: QTY_ALIASES,
    contains: ["quantity", "qty"],
    kind: "number",
  },
  {
    key: "unitCost",
    label: "Unit cost",
    aliases: ["unit_cost", "unit_price"],
    contains: ["unitcost", "unitprice", "price"],
    kind: "number",
  },
  {
    key: "extendedCost",
    label: "Extended cost (line total)",
    aliases: ["total", "cost", "revenue"],
    contains: [
      "extended", "totalcost", "linetotal", "amount", "spend",
      "totalprice", "extcost", "extprice", "lineamount",
      "invoiceamount", "costtotal", "pricetotal",
    ],
    kind: "number",
  },
  {
    key: "category",
    label: "Category",
    aliases: CATEGORY_ALIASES,
    contains: ["category", "type", "class"],
    kind: "text",
  },
  { key: "vendor", label: "Vendor", aliases: [], contains: ["vendor"], kind: "text" },
]

function headerPreview(headers: string[]): string {
  return (
    headers
      .slice(0, 6)
      .map((h) => `"${h}"`)
      .join(", ") + (headers.length > 6 ? ", …" : "")
  )
}

const parseMoney = (v: string): number => parseFloat(v.replace(/[$,]/g, "")) || 0

const toCents = (n: number): number => roundToCents(n)

const productKey = (refNumber: string | undefined, productName: string): string =>
  normalizeSku(refNumber) || productName.trim().toLowerCase()

export interface MappedPricing {
  products: ProposalProduct[]
  totalSpend: number
  totalVolume: number
  distinctCategories: string[]
  detectedCategory: string | null
}

export type MapPricingResult =
  | ({ ok: true } & MappedPricing)
  | { ok: false; reason: "missing-name-and-ref" }

export function mapPricingRows(
  headers: string[],
  rows: Record<string, string>[],
  mappingOverride?: ResolvedMapping,
): MapPricingResult {
  const normHeaders = headers.map(norm)

  let nameIdx: number
  let refIdx: number
  let currentPriceIdx: number
  let priceIdx: number
  let qtyIdx: number
  let costIdx: number
  let categoryIdx: number
  if (mappingOverride) {
    nameIdx = overrideIndex(headers, mappingOverride, "name")
    refIdx = overrideIndex(headers, mappingOverride, "ref")
    currentPriceIdx = overrideIndex(headers, mappingOverride, "currentPrice")
    priceIdx = overrideIndex(headers, mappingOverride, "price")
    qtyIdx = overrideIndex(headers, mappingOverride, "qty")
    costIdx = overrideIndex(headers, mappingOverride, "costBasis")
    categoryIdx = overrideIndex(headers, mappingOverride, "category")
  } else {
    nameIdx = findExact(normHeaders, NAME_ALIASES)
    refIdx = findExact(normHeaders, ITEM_NUMBER_ALIASES)
    currentPriceIdx = findExact(normHeaders, CURRENT_PRICE_ALIASES)
    priceIdx = findExact(normHeaders, [
      "proposed_price",
      "proposedprice",
      ...UNIT_PRICE_ALIASES,
    ])
    if (priceIdx === -1) {
      priceIdx = normHeaders.findIndex(
        (h, i) => i !== currentPriceIdx && h.includes("price"),
      )
    }
    qtyIdx = findExact(normHeaders, QTY_ALIASES)
    costIdx = findExact(normHeaders, COST_BASIS_ALIASES)
    categoryIdx = findCategoryIdx(normHeaders)
  }

  if (nameIdx === -1 && refIdx === -1) {
    return { ok: false, reason: "missing-name-and-ref" }
  }

  const get = (row: Record<string, string>, idx: number): string =>
    idx >= 0 ? (row[headers[idx]] ?? "") : ""

  interface PricingAgg {
    productName: string
    refNumber?: string
    currentPrice?: number
    costBasis?: number
    sumQty: number
    sumPriceTimesQty: number
    qtyWithPrice: number
    sumPrice: number
    priceCount: number
  }
  const grouped = new Map<string, PricingAgg>()
  let totalSpend = 0
  let totalVolume = 0
  const categoryCounts: Record<string, number> = {}

  for (const row of rows) {
    const productName = (nameIdx !== -1 ? get(row, nameIdx) : get(row, refIdx)).trim()
    if (!productName) continue

    const refNumber = refIdx !== -1 ? get(row, refIdx).trim() || undefined : undefined
    const currentPrice =
      currentPriceIdx !== -1 ? parseMoney(get(row, currentPriceIdx)) || undefined : undefined
    const price = priceIdx !== -1 ? parseMoney(get(row, priceIdx)) : 0
    const qty = qtyIdx !== -1 ? parseInt(get(row, qtyIdx).replace(/,/g, "")) || 0 : 0
    const costBasis = costIdx !== -1 ? parseMoney(get(row, costIdx)) || undefined : undefined
    const category = categoryIdx !== -1 ? get(row, categoryIdx).trim() : undefined

    if (category) {
      categoryCounts[category] = (categoryCounts[category] || 0) + 1
    }

    const key = productKey(refNumber, productName)
    let agg = grouped.get(key)
    if (!agg) {
      agg = {
        productName,
        refNumber,
        currentPrice,
        costBasis,
        sumQty: 0,
        sumPriceTimesQty: 0,
        qtyWithPrice: 0,
        sumPrice: 0,
        priceCount: 0,
      }
      grouped.set(key, agg)
    } else {
      if (agg.currentPrice == null && currentPrice != null) agg.currentPrice = currentPrice
      if (agg.costBasis == null && costBasis != null) agg.costBasis = costBasis
      if (!agg.refNumber && refNumber) agg.refNumber = refNumber
    }
    agg.sumQty += qty
    if (price > 0) {
      agg.sumPrice += price
      agg.priceCount++
      if (qty > 0) {
        agg.sumPriceTimesQty += price * qty
        agg.qtyWithPrice += qty
      }
    }

    totalSpend += price * qty
    totalVolume += qty
  }

  const products: ProposalProduct[] = []
  for (const agg of grouped.values()) {
    const proposedPrice =
      agg.qtyWithPrice > 0
        ? agg.sumPriceTimesQty / agg.qtyWithPrice
        : agg.priceCount > 0
          ? agg.sumPrice / agg.priceCount
          : 0
    products.push({
      benchmarkId: `pricing-${Date.now()}-${products.length}`,
      productName: agg.productName,
      refNumber: agg.refNumber,
      proposedPrice,
      currentPrice: agg.currentPrice,
      projectedVolume: agg.sumQty,
      costBasis: agg.costBasis,
      fromPricingFile: true,
    })
  }

  const distinctCategories = Object.keys(categoryCounts).filter(Boolean)
  const detectedCategory =
    distinctCategories.length > 0
      ? Object.entries(categoryCounts).sort((a, b) => b[1] - a[1])[0][0]
      : null

  return { ok: true, products, totalSpend, totalVolume, distinctCategories, detectedCategory }
}

export async function handlePricingRowsImport(
  headers: string[],
  rows: Record<string, string>[],
  mapping: ResolvedMapping,
  setFileUploadProgress: React.Dispatch<React.SetStateAction<FileUploadProgressState>>,
  setNewProposal: React.Dispatch<React.SetStateAction<NewProposalState>>,
  setCustomCategories?: React.Dispatch<React.SetStateAction<string[]>>,
) {
  setFileUploadProgress({ isLoading: true, type: "pricing", progress: 30, message: "Parsing pricing data..." })

  try {
      const mapped = mapPricingRows(headers, rows, mapping)

      if (!mapped.ok) {
        setFileUploadProgress({ isLoading: false, type: null, progress: 0, message: "" })
        toast.error(
          `Pricing file must have a product name or reference number column — found: ${headerPreview(headers)}`,
        )
        return
      }

      setFileUploadProgress({ isLoading: true, type: "pricing", progress: 60, message: "Loading products..." })

      const { products, totalSpend, totalVolume, distinctCategories, detectedCategory } = mapped

      if (products.length === 0) {
        setFileUploadProgress({ isLoading: false, type: null, progress: 0, message: "" })
        toast.error("No valid products found in pricing file")
        return
      }

      if (distinctCategories.length > 0 && setCustomCategories) {
        setCustomCategories((prev) => {
          const existing = new Set(prev.map((c) => c.toLowerCase()))
          const additions = distinctCategories.filter(
            (c) => !existing.has(c.toLowerCase()),
          )
          return additions.length > 0 ? [...prev, ...additions] : prev
        })
      }

      setNewProposal(prev => {
        let mergedProducts = products
        let mergedVolume = totalVolume
        if (prev.products.length > 0 && prev.products.some(p => !p.fromPricingFile)) {
          const existingUsage = prev.products.filter(p => !p.fromPricingFile)
          const matchedUsage = new Set<(typeof existingUsage)[number]>()

          const normalizeRef = (ref: string): string => {
            return (ref || "").toString().trim().toLowerCase()
              .replace(/^0+/, "").replace(/[-_.\s]/g, "").replace(/[^a-z0-9]/g, "")
          }

          let matched = 0
          for (const product of products) {
            const usageMatch = existingUsage.find(u => {
              const usageRef = normalizeRef(u.refNumber || "")
              const pricingRef = normalizeRef(product.refNumber || "")
              if (usageRef && pricingRef) return usageRef === pricingRef
              return (
                product.productName.trim().toLowerCase() ===
                u.productName.trim().toLowerCase()
              )
            })
            if (usageMatch) {
              matchedUsage.add(usageMatch)
              product.projectedVolume = usageMatch.projectedVolume || product.projectedVolume
              product.historicalAvgPrice = usageMatch.historicalAvgPrice
              product.historicalAvgVolume = usageMatch.historicalAvgVolume
              product.monthlyUsage = usageMatch.monthlyUsage
              product.refNumber = product.refNumber || usageMatch.refNumber
              matched++
            }
          }

          mergedProducts = [...products, ...existingUsage.filter(u => !matchedUsage.has(u))]
          mergedVolume = mergedProducts.reduce((sum, p) => sum + (p.projectedVolume || 0), 0)
          toast.success(`Merged pricing with usage: ${matched} matched of ${products.length} products`, {
            id: "builder-pricing-usage-merge",
          })
        }

        const mergedCategories = Array.from(
          new Set([...prev.productCategories, ...distinctCategories]),
        )
        return {
          ...prev,
          products: mergedProducts,
          projectedSpend: prev.projectedSpend > 0 ? prev.projectedSpend : toCents(totalSpend),
          projectedVolume: mergedVolume,
          productCategory:
            prev.productCategory ||
            detectedCategory ||
            mergedCategories[0] ||
            "",
          productCategories: mergedCategories,
        }
      })

      setFileUploadProgress({ isLoading: false, type: null, progress: 100, message: "" })
      if (distinctCategories.length > 0) {
        toast.success(
          `Loaded ${products.length} products. Detected ${distinctCategories.length} categor${distinctCategories.length === 1 ? "y" : "ies"}: ${distinctCategories.slice(0, 4).join(", ")}${distinctCategories.length > 4 ? "…" : ""}. Review the Product Categories chips above to confirm.`,
        )
      } else {
        toast.success(`Loaded ${products.length} products from pricing file`)
        toast.warning(
          "No category column found in the pricing file (we look for headers like 'Category', 'Type', or 'Class'). Pick a Product Category manually before submitting the proposal so the engine can scope rebates correctly.",
          { duration: 8_000 },
        )
      }
  } catch (err) {
    console.error("Pricing rows import error:", err)
    setFileUploadProgress({ isLoading: false, type: null, progress: 0, message: "" })
    toast.error("Failed to import pricing file")
  }
}

export const MAX_USAGE_ROWS = 50_000

export interface MappedUsage {
  products: ProposalProduct[]
  totalVolume: number
  totalRevenue: number
  detectedCategory: string | null
  processedRows: number
  truncated: boolean
}

export type MapUsageResult =
  | ({ ok: true } & MappedUsage)
  | { ok: false; reason: "missing-name" }

export function mapUsageRows(
  headers: string[],
  rows: Record<string, string>[],
  mappingOverride?: ResolvedMapping,
): MapUsageResult {
  const normHeaders = headers.map(norm)

  let vendorIdx: number
  let dateIdx: number
  let nameIdx: number
  let refIdx: number
  let qtyIdx: number
  let unitCostIdx: number
  let extendedCostIdx: number
  let categoryIdx: number
  if (mappingOverride) {
    vendorIdx = overrideIndex(headers, mappingOverride, "vendor")
    dateIdx = overrideIndex(headers, mappingOverride, "date")
    nameIdx = overrideIndex(headers, mappingOverride, "name")
    refIdx = overrideIndex(headers, mappingOverride, "ref")
    qtyIdx = overrideIndex(headers, mappingOverride, "qty")
    unitCostIdx = overrideIndex(headers, mappingOverride, "unitCost")
    extendedCostIdx = overrideIndex(headers, mappingOverride, "extendedCost")
    categoryIdx = overrideIndex(headers, mappingOverride, "category")
  } else {
    vendorIdx = findContains(normHeaders, ["vendor"])
    dateIdx = findContains(normHeaders, ["date", "ordered"])
    nameIdx = findExact(normHeaders, NAME_ALIASES)
    if (nameIdx === -1) {
      nameIdx = normHeaders.findIndex(
        (h) =>
          h.includes("productname") ||
          h.includes("description") ||
          (h.includes("product") && !h.includes("ref")),
      )
    }
    refIdx = findExact(normHeaders, ITEM_NUMBER_ALIASES)
    if (refIdx === -1) {
      refIdx = findContains(normHeaders, ["ref", "sku", "itemnumber", "partnumber"])
    }
    qtyIdx = findExact(normHeaders, QTY_ALIASES)
    if (qtyIdx === -1) qtyIdx = findContains(normHeaders, ["quantity", "qty"])
    unitCostIdx = findExact(normHeaders, ["unit_cost", "unit_price"])
    if (unitCostIdx === -1) {
      unitCostIdx = findContains(normHeaders, ["unitcost", "unitprice", "price"])
    }
    extendedCostIdx = normHeaders.findIndex(
      (h) =>
        [
          "extended", "totalcost", "linetotal", "amount", "spend",
          "totalprice", "extcost", "extprice", "lineamount",
          "invoiceamount", "costtotal", "pricetotal",
        ].some((n) => h.includes(n)) ||
        h === "total" || h === "cost" || h === "revenue",
    )
    categoryIdx = findCategoryIdx(normHeaders)
  }

  if (nameIdx === -1) {
    return { ok: false, reason: "missing-name" }
  }

  const get = (row: Record<string, string>, idx: number): string =>
    idx >= 0 ? (row[headers[idx]] ?? "") : ""

  const productUsageMap: Record<string, {
    productName: string
    refNumber?: string
    vendor?: string
    category?: string
    transactions: {
      date: Date
      month: string
      quantity: number
      unitCost: number
      extendedCost: number
    }[]
  }> = {}

  const truncated = rows.length > MAX_USAGE_ROWS
  const cappedRows = truncated ? rows.slice(0, MAX_USAGE_ROWS) : rows
  let processedRows = 0

  for (const row of cappedRows) {
    const productName = get(row, nameIdx).trim()
    if (!productName) continue

    const refNumber = refIdx !== -1 ? get(row, refIdx).trim() || undefined : undefined
    const key = productKey(refNumber, productName)

    if (!productUsageMap[key]) {
      productUsageMap[key] = {
        productName,
        refNumber,
        vendor: vendorIdx !== -1 ? get(row, vendorIdx).trim() : undefined,
        category: categoryIdx !== -1 ? get(row, categoryIdx).trim() : undefined,
        transactions: [],
      }
    }

    let date = new Date()
    let month = ""
    if (dateIdx !== -1 && get(row, dateIdx)) {
      const dateStr = get(row, dateIdx).trim()
      const mdyMatch = dateStr.match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/)
      if (mdyMatch) {
        date = new Date(parseInt(mdyMatch[3]), parseInt(mdyMatch[1]) - 1, parseInt(mdyMatch[2]))
        month = `${mdyMatch[3]}-${mdyMatch[1].padStart(2, "0")}`
      } else {
        const ymdMatch = dateStr.match(/(\d{4})-(\d{1,2})-(\d{1,2})/)
        if (ymdMatch) {
          date = new Date(parseInt(ymdMatch[1]), parseInt(ymdMatch[2]) - 1, parseInt(ymdMatch[3]))
          month = `${ymdMatch[1]}-${ymdMatch[2].padStart(2, "0")}`
        }
      }
    }
    if (!month) {
      month = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`
    }

    const quantity = qtyIdx !== -1 ? parseInt(get(row, qtyIdx).replace(/,/g, "")) || 0 : 1
    const unitCost = unitCostIdx !== -1 ? parseMoney(get(row, unitCostIdx)) : 0
    const extendedCost = extendedCostIdx !== -1
      ? parseMoney(get(row, extendedCostIdx)) || (unitCost * quantity)
      : (unitCost * quantity)

    productUsageMap[key].transactions.push({
      date,
      month,
      quantity,
      unitCost,
      extendedCost,
    })
    processedRows++
  }

  const products: ProposalProduct[] = []
  let totalVolume = 0
  let totalRevenue = 0
  const categoryCounts: Record<string, number> = {}

  for (const [, data] of Object.entries(productUsageMap)) {
    const monthlyAggregates: Record<string, { volume: number; revenue: number; totalUnitCost: number; count: number }> = {}

    for (const tx of data.transactions) {
      if (!monthlyAggregates[tx.month]) {
        monthlyAggregates[tx.month] = { volume: 0, revenue: 0, totalUnitCost: 0, count: 0 }
      }
      monthlyAggregates[tx.month].volume += tx.quantity
      monthlyAggregates[tx.month].revenue += tx.extendedCost
      monthlyAggregates[tx.month].totalUnitCost += tx.unitCost
      monthlyAggregates[tx.month].count++
    }

    const monthlyUsage = Object.entries(monthlyAggregates)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([m, agg]) => ({
        month: m,
        volume: agg.volume,
        revenue: agg.revenue,
        avgPrice: agg.count > 0 ? agg.totalUnitCost / agg.count : 0,
      }))

    const totalVol = monthlyUsage.reduce((sum, m) => sum + m.volume, 0)
    const totalRev = monthlyUsage.reduce((sum, m) => sum + m.revenue, 0)
    const avgPrice =
      totalVol > 0
        ? totalRev / totalVol
        : monthlyUsage.length > 0
          ? monthlyUsage.reduce((sum, m) => sum + m.avgPrice, 0) / monthlyUsage.length
          : 0

    if (data.category) {
      categoryCounts[data.category] = (categoryCounts[data.category] || 0) + 1
    }

    products.push({
      benchmarkId: `usage-${Date.now()}-${products.length}`,
      productName: data.productName,
      refNumber: data.refNumber,
      proposedPrice: 0,
      fromPricingFile: false,
      projectedVolume: totalVol,
      historicalAvgPrice: avgPrice,
      historicalAvgVolume: totalVol,
      monthlyUsage: monthlyUsage.length > 0 ? monthlyUsage : undefined,
    })

    totalVolume += totalVol
    totalRevenue += totalRev
  }

  products.sort((a, b) => {
    const aRev = a.monthlyUsage?.reduce((sum, m) => sum + m.revenue, 0) || 0
    const bRev = b.monthlyUsage?.reduce((sum, m) => sum + m.revenue, 0) || 0
    return bRev - aRev
  })

  const detectedCategory =
    Object.keys(categoryCounts).length > 0
      ? Object.entries(categoryCounts).sort((a, b) => b[1] - a[1])[0][0]
      : null

  return { ok: true, products, totalVolume, totalRevenue, detectedCategory, processedRows, truncated }
}

export async function handleUsageRowsImport(
  headers: string[],
  rows: Record<string, string>[],
  mapping: ResolvedMapping,
  setFileUploadProgress: React.Dispatch<React.SetStateAction<FileUploadProgressState>>,
  setNewProposal: React.Dispatch<React.SetStateAction<NewProposalState>>,
) {
  try {
      const rowCount = Math.min(rows.length, MAX_USAGE_ROWS)
      setFileUploadProgress({
        isLoading: true,
        type: "usage",
        progress: 30,
        message: `Processing ${rowCount.toLocaleString()} row${rowCount === 1 ? "" : "s"}...`,
      })
      await new Promise(resolve => setTimeout(resolve, 0))

      const mapped = mapUsageRows(headers, rows, mapping)

      if (!mapped.ok) {
        setFileUploadProgress({ isLoading: false, type: null, progress: 0, message: "" })
        toast.error(
          `Usage file must have a product name column — found: ${headerPreview(headers)}`,
        )
        return
      }

      const { products, totalVolume, totalRevenue, detectedCategory, processedRows, truncated } = mapped

      if (products.length === 0) {
        setFileUploadProgress({ isLoading: false, type: null, progress: 0, message: "" })
        toast.error("No valid product data found in usage file")
        return
      }

      setFileUploadProgress({ isLoading: true, type: "usage", progress: 90, message: "Matching with pricing data..." })

      let matchedWithPricing = 0
      let addedNew = 0

      setNewProposal(prev => {
        if (prev.products.length > 0) {
          const updatedProducts = [...prev.products]

          const normalizeRef = (ref: string): string => {
            return (ref || "").toString().trim().toLowerCase()
              .replace(/^0+/, "").replace(/[-_.\s]/g, "").replace(/[^a-z0-9]/g, "")
          }

          for (const usageProduct of products) {
            const existingIdx = updatedProducts.findIndex(p => {
              const usageRef = normalizeRef(usageProduct.refNumber || "")
              const pricingRef = normalizeRef(p.refNumber || "")
              if (usageRef && pricingRef && (usageRef === pricingRef || usageRef.includes(pricingRef) || pricingRef.includes(usageRef))) return true
              const pNameLower = p.productName.toLowerCase()
              const usageNameLower = usageProduct.productName.toLowerCase()
              return pNameLower === usageNameLower || pNameLower.includes(usageNameLower) || usageNameLower.includes(pNameLower)
            })

            if (existingIdx !== -1) {
              updatedProducts[existingIdx] = {
                ...updatedProducts[existingIdx],
                projectedVolume: usageProduct.projectedVolume,
                historicalAvgPrice: usageProduct.historicalAvgPrice,
                historicalAvgVolume: usageProduct.historicalAvgVolume,
                monthlyUsage: usageProduct.monthlyUsage,
                refNumber: updatedProducts[existingIdx].refNumber || usageProduct.refNumber,
              }
              matchedWithPricing++
            } else {
              addedNew++
            }
          }

          return {
            ...prev,
            products: updatedProducts,
            projectedSpend: prev.projectedSpend > 0 ? prev.projectedSpend : toCents(totalRevenue),
            projectedVolume: prev.projectedVolume + totalVolume,
            totalOpportunity: prev.totalOpportunity + totalRevenue,
            productCategory: prev.productCategory || detectedCategory || prev.productCategory,
          }
        } else {
          addedNew = products.length
          return {
            ...prev,
            products: [...prev.products, ...products],
            projectedSpend: prev.projectedSpend > 0 ? prev.projectedSpend : toCents(totalRevenue),
            projectedVolume: prev.projectedVolume + totalVolume,
            totalOpportunity: prev.totalOpportunity + totalRevenue,
            productCategory: prev.productCategory || detectedCategory || prev.productCategory,
          }
        }
      })

      setFileUploadProgress({ isLoading: false, type: null, progress: 100, message: "" })

      if (truncated) {
        toast.warning(`File truncated: processed first ${MAX_USAGE_ROWS.toLocaleString()} rows of ${rows.length.toLocaleString()}`)
      }

      const matchInfo = matchedWithPricing > 0 ? ` Matched ${matchedWithPricing} products with pricing data.` : ""
      const skippedInfo = addedNew > 0 ? ` (${addedNew} usage-only products not in pricing file)` : ""
      toast.success(
        `Processed ${products.length} products from ${processedRows.toLocaleString()} transactions.` +
        matchInfo + skippedInfo
      )
  } catch (err) {
    console.error("Usage rows import error:", err)
    setFileUploadProgress({ isLoading: false, type: null, progress: 0, message: "" })
    toast.error("Failed to import usage file")
  }
}

export function generateTermsFromNotes(
  newProposal: NewProposalState,
  setNewProposal: React.Dispatch<React.SetStateAction<NewProposalState>>,
): TermSuggestionsState["data"] {
  const notes = newProposal.aiNotes.toLowerCase()
  const generatedTerms: NewProposalState["terms"] = []
  const suggestedTerms: { type: string; description: string; rationale: string }[] = []
  const negotiationAdvice: string[] = []
  const riskFactors: string[] = []

  const spendMatch = newProposal.aiNotes.match(/\$?([\d,.]+)\s*(million|m|k|thousand)?\s*(annual\s*)?(spend|revenue)?/i)
  const shareMatch = newProposal.aiNotes.match(/(\d+)\s*%?\s*(?:market\s*)?share/i)
  const yearMatch = newProposal.aiNotes.match(/(\d+)\s*-?\s*year/i)
  const hasCompetitor = notes.includes("compet") || notes.includes("rival") || notes.includes("alternative")
  const hasExclusivity = notes.includes("exclusive") || notes.includes("primary") || notes.includes("sole source")
  const hasUrgency = notes.includes("urgent") || notes.includes("deadline") || notes.includes("end of month") || notes.includes("decision needed")
  const hasGrowth = notes.includes("growth") || notes.includes("increase") || notes.includes("expand")
  const hasTiered = notes.includes("tier") || notes.includes("volume") || notes.includes("incentive")
  const hasRelationship = notes.includes("relationship") || notes.includes("years") || notes.includes("loyal") || notes.includes("customer for")
  const contractYears = yearMatch ? parseInt(yearMatch[1]) : 0
  const sharePercent = shareMatch ? parseInt(shareMatch[1]) : hasExclusivity ? 70 : 0

  if (spendMatch || notes.includes("spend") || notes.includes("annual")) {
    let targetValue = newProposal.projectedSpend || 500000
    if (spendMatch && spendMatch[1]) {
      const num = parseFloat(spendMatch[1].replace(/,/g, ""))
      const multiplier = spendMatch[2]?.toLowerCase()
      if (multiplier === "million" || multiplier === "m") {
        targetValue = num * 1000000
      } else if (multiplier === "k" || multiplier === "thousand") {
        targetValue = num * 1000
      } else {
        targetValue = num
      }
    }
    const rebatePct = targetValue >= 1000000 ? 3.5 : targetValue >= 500000 ? 3 : 2.5
    generatedTerms.push({
      id: `suggested-spend-${Date.now()}`,
      termType: "spend_rebate",
      name: "Annual Spend Rebate",
      targetType: "spend",
      targetValue,
      rebatePercent: rebatePct,
      rebateType: "percent",
      tiers: [],
    })
    suggestedTerms.push({
      type: "Annual Spend Rebate",
      description: `${rebatePct}% rebate on ${targetValue >= 1000000 ? "$" + (targetValue / 1000000).toFixed(1) + "M" : "$" + (targetValue / 1000).toFixed(0) + "K"} annual spend commitment`,
      rationale: `A spend-based rebate locks in volume commitment. At this spend level, ${rebatePct}% is competitive with market benchmarks while maintaining healthy margins.`,
    })
    negotiationAdvice.push(
      `Push for: A higher spend threshold with a proportionally higher rebate (e.g., ${rebatePct + 0.5}% at 120% of target) to incentivize over-performance.`
    )
  }

  if (shareMatch || hasExclusivity || notes.includes("market share") || notes.includes("partnership")) {
    generatedTerms.push({
      id: `suggested-share-${Date.now()}`,
      termType: "market_share_rebate",
      name: "Market Share Commitment",
      targetType: "market_share",
      targetValue: sharePercent,
      rebatePercent: sharePercent >= 60 ? 2.5 : 2,
      rebateType: "percent",
      tiers: [],
    })
    setNewProposal(prev => ({ ...prev, marketShareCommitment: sharePercent }))
    suggestedTerms.push({
      type: "Market Share Commitment",
      description: `${sharePercent}% share commitment with ${sharePercent >= 60 ? "2.5" : "2"}% compliance rebate`,
      rationale: hasExclusivity
        ? "Exclusivity requests justify a premium rebate — the vendor gains predictable volume while the facility gets pricing certainty."
        : `A ${sharePercent}% share target is achievable and demonstrates commitment without locking the facility into an unrealistic compliance burden.`,
    })
    if (sharePercent >= 70) {
      negotiationAdvice.push(
        "Concede on: Slightly higher rebate percentage for high share commitment — the guaranteed volume more than compensates."
      )
      riskFactors.push(`${sharePercent}% share commitment is aggressive. If the facility can't maintain compliance, rebate clawback could damage the relationship.`)
    }
    negotiationAdvice.push(
      "Push for: Quarterly compliance reporting rather than annual, so course-corrections can happen early."
    )
  }

  if (yearMatch) {
    const years = parseInt(yearMatch[1])
    setNewProposal(prev => ({ ...prev, contractLength: years * 12 }))
    suggestedTerms.push({
      type: "Contract Duration",
      description: `${years}-year agreement with annual price escalator cap of 2-3%`,
      rationale: years >= 3
        ? "A multi-year deal provides revenue stability. Include a price escalator cap to protect against cost inflation while keeping the facility comfortable with long-term commitment."
        : "A shorter contract reduces lock-in risk for both parties. Consider including an auto-renewal clause with a 90-day opt-out window.",
    })
    if (years >= 3) {
      negotiationAdvice.push(
        `Push for: Annual review meetings built into the contract to discuss performance and adjust terms — this keeps the relationship active.`
      )
      negotiationAdvice.push(
        `Concede on: A 90-day termination clause after year 1 — it shows confidence in your value and reduces the facility's perceived risk.`
      )
    }
    if (years >= 5) {
      riskFactors.push("5+ year contracts carry product obsolescence risk. Consider including technology refresh clauses.")
    }
  }

  if (hasGrowth) {
    generatedTerms.push({
      id: `suggested-growth-${Date.now()}`,
      termType: "volume_rebate",
      name: "Growth Incentive Rebate",
      targetType: "volume",
      targetValue: 10,
      rebatePercent: 2,
      rebateType: "percent",
      tiers: [],
    })
    suggestedTerms.push({
      type: "Growth Incentive",
      description: "2% bonus rebate for 10%+ year-over-year volume growth",
      rationale: "Growth-based incentives align both parties' interests. The vendor gains market share expansion while the facility is rewarded for consolidating purchases.",
    })
    negotiationAdvice.push(
      "Push for: Growth measured against a rolling baseline rather than a fixed baseline to prevent sandbagging in year 1."
    )
  }

  if (hasTiered) {
    generatedTerms.push({
      id: `suggested-tiered-${Date.now()}`,
      termType: "volume_rebate",
      name: "Tiered Volume Rebate",
      targetType: "volume",
      targetValue: newProposal.projectedVolume || 100,
      rebatePercent: 0,
      rebateType: "percent",
      tiers: [
        { _uid: crypto.randomUUID(), min: 100, value: 1 },
        { _uid: crypto.randomUUID(), min: 250, value: 2 },
        { _uid: crypto.randomUUID(), min: 500, value: 3 },
      ],
    })
    suggestedTerms.push({
      type: "Tiered Volume Rebate",
      description: "Progressive rebate: 1% at 100 units, 2% at 250 units, 3% at 500+ units",
      rationale: "Tiered structures motivate increasing purchases. The facility always benefits from buying more, and each tier is profitable for the vendor at the corresponding volume.",
    })
    negotiationAdvice.push(
      "Concede on: A lower entry tier threshold if the facility has historically low volume — it builds trust and hooks them into the program."
    )
  }

  let competitiveStrategy: string | null = null
  if (hasCompetitor) {
    competitiveStrategy = "A competitor is in the picture. Focus on total value of partnership (service, reliability, clinical support) rather than matching price point-for-point. If you must match pricing, do it through rebate structures that lock in volume rather than straight price reductions that erode your ASP."
    negotiationAdvice.push(
      "Push for: A head-to-head product evaluation or trial period rather than a straight price match — this leverages product quality advantages."
    )
    riskFactors.push("Competing offer present. Avoid a race-to-the-bottom on price — differentiate on service and total cost of ownership.")
  }

  let urgencyAssessment: string | null = null
  if (hasUrgency) {
    urgencyAssessment = "The deal has time pressure. This can work in your favor — offer a limited-time signing bonus (e.g., additional 0.5% rebate for signing within 2 weeks) to create urgency while maintaining your standard pricing structure."
    negotiationAdvice.push(
      "Push for: Quick close by offering a time-limited signing incentive rather than permanent price concessions."
    )
    riskFactors.push("Urgency may be artificial negotiation pressure. Verify the timeline before making concessions.")
  }

  if (hasRelationship) {
    negotiationAdvice.push(
      "Leverage the existing relationship — propose a loyalty tier or renewal bonus that rewards continued partnership."
    )
    suggestedTerms.push({
      type: "Loyalty Renewal Bonus",
      description: "0.5% additional rebate applied at contract renewal for continuous partners",
      rationale: "Rewarding long-term customers reduces churn risk and costs less than acquiring new business. This signals that the vendor values the relationship.",
    })
  }

  let strengthPoints = 0
  if (contractYears >= 2) strengthPoints += 2
  if (sharePercent >= 50) strengthPoints += 2
  if (hasRelationship) strengthPoints += 1
  if (hasExclusivity) strengthPoints += 2
  if (hasCompetitor) strengthPoints -= 1
  if (hasUrgency) strengthPoints -= 1
  const dealStrength: "strong" | "moderate" | "weak" =
    strengthPoints >= 4 ? "strong" : strengthPoints >= 1 ? "moderate" : "weak"

  const recommendedDiscount =
    dealStrength === "strong" ? "2-4% off list"
    : dealStrength === "moderate" ? "5-8% off list"
    : "8-12% off list (competitive situation)"

  if (generatedTerms.length > 0) {
    setNewProposal(prev => {
      const existingTypes = prev.terms.map(t => t.termType)
      const newTerms = generatedTerms.filter(t => !existingTypes.includes(t.termType))
      return {
        ...prev,
        terms: [...prev.terms, ...newTerms],
      }
    })
    toast.success(`Suggested ${generatedTerms.length} deal term(s) from your notes (rule-based keyword matching). Review below.`)
  } else {
    setNewProposal(prev => ({
      ...prev,
      terms: [...prev.terms, {
        id: `suggested-default-${Date.now()}`,
        termType: "spend_rebate" as const,
        name: "Standard Spend Rebate",
        targetType: "spend" as const,
        targetValue: prev.projectedSpend || 500000,
        rebatePercent: 2.5,
        rebateType: "percent" as const,
        tiers: [],
      }],
    }))
    suggestedTerms.push({
      type: "Standard Spend Rebate",
      description: "2.5% rebate on projected annual spend",
      rationale: "A standard spend rebate is a safe starting point. Add more detail to your notes (spend targets, market share goals, contract length) for more specific recommendations.",
    })
    toast.info("Added a standard spend rebate term. Add more details to your notes for specific suggestions.")
  }

  if (negotiationAdvice.length === 0) {
    negotiationAdvice.push(
      "Push for: Multi-year commitment in exchange for better rebate tiers.",
      "Concede on: Small administrative items (reporting frequency, payment terms) to build goodwill.",
      "Avoid: Upfront price reductions without volume commitment — use rebates to protect your ASP."
    )
  }
  if (riskFactors.length === 0) {
    riskFactors.push("No significant risk signals detected in the deal notes. Proceed with standard terms.")
  }

  return {
    dealStrength,
    recommendedDiscount,
    negotiationAdvice,
    suggestedTerms,
    riskFactors,
    competitiveStrategy,
    urgencyAssessment: urgencyAssessment ?? undefined,
  }
}
