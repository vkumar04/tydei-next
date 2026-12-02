import type { ContractPricingItem } from "@/lib/actions/pricing-files"
import { parseCsvRow } from "@/lib/csv/parse-row"

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "")

function findHeader(normHeaders: string[], _rawHeaders: string[], ...aliases: string[]): number {
  return aliases.map(norm).reduce<number>(
    (found, a) => (found >= 0 ? found : normHeaders.indexOf(a)),
    -1,
  )
}

export const ITEM_NUMBER_ALIASES = [
  "vendor_item_no", "vendoritemno", "vendoritem",
  "item_no", "itemno", "sku",
  "part_no", "partnumber", "partno", "catalog_no",
  "itemnumber", "item", "itemid", "itemcode",
  "stockno", "stocknumber", "materialid", "materialnumber",
  "productid", "productcode", "vendorpart", "vendorcatalog",
  "catalogno", "catalognumber", "referenceno", "refno", "refnumber",
  "referencenumber", "reference",
  "catalogitem", "catalogitemno", "catalog",
  "referencenumer", "reference_numer",
  "vendor_item_number", "vendoritemnumber", "item_number",
  "productno", "productnumber", "productref", "productrefnumber",
  "prodcd", "prod_cd", "prodno", "prod_no", "prodid", "prod_id",
  "itemcd", "item_cd",
]

export const DESCRIPTION_ALIASES = [
  "description", "desc", "product_description", "productdescription", "item_description",
  "productdesc", "itemname", "materialname", "materialdesc",
  "fulldescription",
  "prod_description", "proddescription", "prod_desc",
  "itemdescription",
]

export const UNIT_PRICE_ALIASES = [
  "contract_price", "contractprice", "unit_price", "unitprice", "price", "cost",
  "netprice", "yourprice", "discountprice", "discountedprice",
  "negotiatedprice", "agreementprice", "contractcost", "netcost",
  "sellprice", "sellingprice", "customerprice",
  "directbxprice", "direct_bx_price",
  "indirectbxprice", "indirect_bx_price",
  "bxprice", "bx_price",
  "directdzprice", "direct_dz_price",
  "indirectdzprice", "indirect_dz_price",
  "dzprice", "dz_price",
]

export const CATEGORY_ALIASES = [
  "category", "product_category", "department",
  "productcategory", "productcatgory",
  "productline", "productgroup", "producttype",
  "segment", "classification", "dept", "division",
]

export function detectPricingColumnMapping(rawHeaders: string[]): Record<string, string> {
  const normHeaders = rawHeaders.map(norm)

  const idxItem = findHeader(normHeaders, rawHeaders, ...ITEM_NUMBER_ALIASES)
  const idxDesc = findHeader(normHeaders, rawHeaders, ...DESCRIPTION_ALIASES)
  const idxPrice = findHeader(normHeaders, rawHeaders, ...UNIT_PRICE_ALIASES)
  const idxList = findHeader(normHeaders, rawHeaders,
    "list_price", "listprice", "msrp", "retail_price",
    "catalogprice", "regularprice", "standardprice",
    "fullprice", "originalprice",
  )
  const idxCat = findHeader(normHeaders, rawHeaders, ...CATEGORY_ALIASES)
  const idxUom = findHeader(normHeaders, rawHeaders,
    "uom", "unit_of_measure", "unit",
    "unitofmeasure", "packsize", "packaging", "pkg", "measure",
    "um",
  )
  const idxCarve = findHeader(normHeaders, rawHeaders,
    "carve_out_percent", "carveoutpercent", "carve_out_pct", "carveoutpct",
    "carveout", "carve_out", "carveoutpercentage",
    "carveoutrate", "carve_out_rate",
  )

  const autoMap: Record<string, string> = {}
  if (idxItem >= 0) autoMap.vendorItemNo = rawHeaders[idxItem]
  if (idxDesc >= 0) autoMap.description = rawHeaders[idxDesc]
  if (idxPrice >= 0) autoMap.unitPrice = rawHeaders[idxPrice]
  if (idxList >= 0) autoMap.listPrice = rawHeaders[idxList]
  if (idxCat >= 0) autoMap.category = rawHeaders[idxCat]
  if (idxUom >= 0) autoMap.uom = rawHeaders[idxUom]
  if (idxCarve >= 0) autoMap.carveOutPercent = rawHeaders[idxCarve]

  return autoMap
}

export function pricingNeedsManualMapping(
  autoMap: Record<string, string>,
  rawHeaders: string[],
): boolean {
  if (!autoMap.vendorItemNo || !autoMap.unitPrice) return true
  if (autoMap.category) return false
  const mapped = new Set(Object.values(autoMap))
  return rawHeaders.some((h) => h.trim() !== "" && !mapped.has(h))
}

export function buildPricingItems(
  dataRows: string[][],
  rawHeaders: string[],
  colMapping: Record<string, string>,
): ContractPricingItem[] {
  const indexOf = (field: string) => {
    const col = colMapping[field]
    return col ? rawHeaders.indexOf(col) : -1
  }

  const idxItem = indexOf("vendorItemNo")
  const idxDesc = indexOf("description")
  const idxPrice = indexOf("unitPrice")
  const idxList = indexOf("listPrice")
  const idxCat = indexOf("category")
  const idxUom = indexOf("uom")
  const idxCarve = indexOf("carveOutPercent")

  return dataRows
    .map((vals) => {
      const g = (idx: number) => (idx >= 0 ? vals[idx] ?? "" : "")
      const rawCarve = g(idxCarve).replace(/[^0-9.-]/g, "")
      let carveOutPercent: number | undefined
      if (rawCarve) {
        const n = parseFloat(rawCarve)
        if (Number.isFinite(n) && n > 0) {
          carveOutPercent = n > 1 ? n / 100 : n
        }
      }
      return {
        vendorItemNo: g(idxItem),
        description: g(idxDesc) || undefined,
        unitPrice: parseFloat(g(idxPrice).replace(/[^0-9.-]/g, "") || "0"),
        listPrice:
          parseFloat(g(idxList).replace(/[^0-9.-]/g, "") || "0") || undefined,
        category: g(idxCat) || undefined,
        uom: g(idxUom) || "EA",
        carveOutPercent,
      }
    })
    .filter((i) => i.vendorItemNo)
}

export interface ParsedPricingFile {
  items: ContractPricingItem[]
  categories: string[]
  rawHeaders: string[]
  rawRows: Record<string, string>[]
  autoMapping: Record<string, string>
  needsManualMapping: boolean
}

export async function parsePricingFile(file: File): Promise<ParsedPricingFile> {
  const ext = file.name.split(".").pop()?.toLowerCase()
  if (!["csv", "xlsx", "xls"].includes(ext ?? "")) {
    throw new Error("Please upload a CSV or Excel (.xlsx/.xls) pricing file")
  }

  let rawHeaders: string[] = []
  let dataRows: string[][] = []

  if (ext === "xlsx" || ext === "xls") {
    const formData = new FormData()
    formData.append("file", file)
    const res = await fetch("/api/parse-file", {
      method: "POST",
      body: formData,
    })
    if (!res.ok) {
      const body = await res.json().catch(() => null)
      throw new Error((body as { error?: string } | null)?.error ?? "Failed to parse Excel file")
    }
    const parsed = (await res.json()) as { headers: string[]; rows: Record<string, string>[] }
    rawHeaders = parsed.headers
    dataRows = parsed.rows.map((row) => rawHeaders.map((h) => row[h] ?? ""))
  } else {
    let text = await file.text()
    if (text.charCodeAt(0) === 0xFEFF) {
      text = text.slice(1)
    }
    const lines = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n").filter((l) => l.trim())
    rawHeaders = parseCsvRow(lines[0] ?? "").map((h) => h.replace(/^"|"$/g, ""))
    dataRows = lines.slice(1).map((line) => parseCsvRow(line))
  }

  const autoMap = detectPricingColumnMapping(rawHeaders)
  const needsManualMapping = pricingNeedsManualMapping(autoMap, rawHeaders)

  const recordRows = dataRows.map((vals) => {
    const row: Record<string, string> = {}
    rawHeaders.forEach((h, i) => { row[h] = vals[i] ?? "" })
    return row
  })

  const items = needsManualMapping ? [] : buildPricingItems(dataRows, rawHeaders, autoMap)
  const categories = Array.from(
    new Set(items.map((i) => i.category).filter((c): c is string => !!c))
  )

  return { items, categories, rawHeaders, rawRows: recordRows, autoMapping: autoMap, needsManualMapping }
}
