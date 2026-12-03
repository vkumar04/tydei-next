import { prisma } from "@/lib/db"
import { Prisma } from "@/lib/generated/prisma/client"
import { normalizeSku } from "@/lib/contracts/normalize-sku"
import { escapeLike, insensitiveContains } from "@/lib/db/insensitive-equals"
import {
  contractPriceInForceOn,
  loadContractPricesBySku,
  toPOContractPrice,
  type POContractOption,
  type POContractPrice,
} from "@/lib/purchase-orders/line-contracts"

export type POProductSource = "contract" | "catalog" | "cog"

export interface POProductResult {
  id: string
  source: POProductSource
  vendorItemNo: string
  description: string
  unitPrice: number
  contractPrice: number | null
  listPrice: number | null
  uom: string
  category: string | null
  contractId: string | null
  contractName: string | null
  onContract: boolean
}

export interface OffContractProductCandidate {
  id: string
  source: "catalog" | "cog"
  vendorItemNo: string
  description: string
  unitPrice: number | null
  listPrice: number | null
  uom: string
  category: string | null
}

const SOURCE_RANK: Record<POProductSource, number> = {
  contract: 0,
  catalog: 1,
  cog: 2,
}

function contractResult(price: POContractPrice): POProductResult {
  return {
    id: `contract:${price.pricingId}`,
    source: "contract",
    vendorItemNo: price.vendorItemNo,
    description: price.description?.trim() || price.vendorItemNo,
    unitPrice: price.unitPrice,
    contractPrice: price.unitPrice,
    listPrice: price.listPrice,
    uom: price.uom || "EA",
    category: price.category,
    contractId: price.contractId,
    contractName: price.contractName,
    onContract: true,
  }
}

function offContractResult(c: OffContractProductCandidate): POProductResult {
  return {
    id: `${c.source}:${c.id}`,
    source: c.source,
    vendorItemNo: c.vendorItemNo,
    description: c.description.trim() || c.vendorItemNo,
    unitPrice: c.unitPrice ?? c.listPrice ?? 0,
    contractPrice: null,
    listPrice: c.listPrice,
    uom: c.uom || "EA",
    category: c.category,
    contractId: null,
    contractName: null,
    onContract: false,
  }
}

export function rankPOProducts(input: {
  query?: string
  contractPrices: readonly POContractPrice[]
  offContract: readonly OffContractProductCandidate[]
  limit: number
}): POProductResult[] {
  const queryKey = normalizeSku(input.query)
  const results: POProductResult[] = []
  const seenContractRows = new Set<string>()
  const contractSkuKeys = new Set<string>()
  for (const price of input.contractPrices) {
    if (seenContractRows.has(price.pricingId)) continue
    seenContractRows.add(price.pricingId)
    contractSkuKeys.add(normalizeSku(price.vendorItemNo))
    results.push(contractResult(price))
  }
  const seenOffKeys = new Set<string>()
  const offSorted = [...input.offContract].sort(
    (a, b) => SOURCE_RANK[a.source] - SOURCE_RANK[b.source],
  )
  for (const candidate of offSorted) {
    const key = normalizeSku(candidate.vendorItemNo)
    if (!key || contractSkuKeys.has(key) || seenOffKeys.has(key)) continue
    seenOffKeys.add(key)
    results.push(offContractResult(candidate))
  }
  const exactRank = (r: POProductResult) =>
    queryKey && normalizeSku(r.vendorItemNo) === queryKey ? 0 : 1
  results.sort((a, b) => {
    const exact = exactRank(a) - exactRank(b)
    if (exact !== 0) return exact
    const source = SOURCE_RANK[a.source] - SOURCE_RANK[b.source]
    if (source !== 0) return source
    const item = a.vendorItemNo.localeCompare(b.vendorItemNo)
    if (item !== 0) return item
    const contract = (a.contractName ?? "").localeCompare(b.contractName ?? "")
    if (contract !== 0) return contract
    return a.id.localeCompare(b.id)
  })
  return results.slice(0, Math.max(0, Math.trunc(input.limit)))
}

export async function findPOProducts(input: {
  contracts: readonly POContractOption[]
  query?: string
  offContract: readonly OffContractProductCandidate[]
  limit: number
  orderDate?: Date
}): Promise<POProductResult[]> {
  const { contracts, offContract, limit, orderDate } = input
  const query = input.query?.trim() ?? ""
  const take = Math.max(0, Math.trunc(limit))
  if (take === 0) return []

  const contractById = new Map(contracts.map((c) => [c.id, c]))
  const contractIds = contracts.map((c) => c.id)
  const matched =
    contractIds.length === 0
      ? []
      : await prisma.contractPricing.findMany({
          where: {
            contractId: { in: contractIds },
            ...(query
              ? {
                  OR: [
                    { vendorItemNo: insensitiveContains(query) },
                    { description: insensitiveContains(query) },
                  ],
                }
              : {}),
          },
          orderBy: [{ vendorItemNo: "asc" }, { id: "asc" }],
          take,
        })
  const contractPrices: POContractPrice[] = []
  for (const row of matched) {
    const contract = contractById.get(row.contractId)
    if (!contract) continue
    const price = toPOContractPrice(row, contract)
    if (orderDate && !contractPriceInForceOn(price, orderDate)) continue
    contractPrices.push(price)
  }

  const exact = await loadContractPricesBySku(
    prisma,
    contracts,
    [query, ...offContract.map((c) => c.vendorItemNo)],
    orderDate,
  )
  for (const prices of exact.values()) contractPrices.push(...prices)

  return rankPOProducts({ query, contractPrices, offContract, limit: take })
}

export async function findCogProductCandidates(input: {
  facilityId: string
  vendorId: string
  query: string
  limit: number
}): Promise<OffContractProductCandidate[]> {
  const take = Math.max(0, Math.trunc(input.limit))
  const query = input.query.trim()
  if (take === 0 || !query) return []
  const pattern = `%${escapeLike(query)}%`
  const rows = await prisma.$queryRaw<
    {
      id: string
      vendorItemNo: string
      inventoryDescription: string
      unitCost: Prisma.Decimal
      category: string | null
    }[]
  >`
    SELECT DISTINCT ON (cr."vendorItemNo")
      cr.id,
      cr."vendorItemNo",
      cr."inventoryDescription",
      cr."unitCost",
      cr.category
    FROM cog_record cr
    WHERE cr."facilityId" = ${input.facilityId}
      AND cr."vendorId" = ${input.vendorId}
      AND cr."vendorItemNo" IS NOT NULL
      AND cr."vendorItemNo" <> ''
      AND (
        cr."vendorItemNo" ILIKE ${pattern}
        OR cr."inventoryDescription" ILIKE ${pattern}
        OR cr."inventoryNumber" ILIKE ${pattern}
      )
    ORDER BY cr."vendorItemNo" ASC, cr."transactionDate" DESC, cr.id ASC
    LIMIT ${take}
  `
  return rows.map((r) => ({
    id: r.id,
    source: "cog" as const,
    vendorItemNo: r.vendorItemNo,
    description: r.inventoryDescription,
    unitPrice: Number(r.unitCost),
    listPrice: null,
    uom: "EA",
    category: r.category,
  }))
}

export function pricingFileCandidates(
  rows: readonly {
    id: string
    vendorItemNo: string
    productDescription: string
    contractPrice: Prisma.Decimal | number | null
    listPrice: Prisma.Decimal | number | null
    uom: string
    category: string | null
  }[],
): OffContractProductCandidate[] {
  return rows.map((r) => ({
    id: r.id,
    source: "catalog" as const,
    vendorItemNo: r.vendorItemNo,
    description: r.productDescription,
    unitPrice:
      r.contractPrice != null
        ? Number(r.contractPrice)
        : r.listPrice != null
          ? Number(r.listPrice)
          : null,
    listPrice: r.listPrice == null ? null : Number(r.listPrice),
    uom: r.uom,
    category: r.category,
  }))
}
