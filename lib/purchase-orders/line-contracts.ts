import { prisma } from "@/lib/db"
import { Prisma } from "@/lib/generated/prisma/client"
import { contractsOwnedByFacility } from "@/lib/actions/contracts-auth"
import { contractsCoveringVendorsWhere } from "@/lib/contracts/contract-vendor-ids"
import { engineEligibleContractOnDateWhere } from "@/lib/contracts/lifecycle-status"
import { normalizeSku } from "@/lib/contracts/normalize-sku"
import { skuKeySql } from "@/lib/divisions/visible-pricing-items"
import {
  pickLineContract,
  poLineSkuKey,
  summarizePOContract,
  type POContractSummary,
} from "@/lib/purchase-orders/resolve-line-contract"

type Db = Prisma.TransactionClient | typeof prisma

export function facilityPOContractWhere(
  facilityId: string,
  vendorId: string,
  orderDate: Date,
): Prisma.ContractWhereInput {
  return {
    AND: [
      contractsOwnedByFacility(facilityId),
      contractsCoveringVendorsWhere([vendorId]),
      engineEligibleContractOnDateWhere(orderDate),
    ],
  }
}

export interface POContractOption {
  id: string
  name: string
  effectiveDate: Date
  expirationDate: Date
}

export interface POContractPrice {
  pricingId: string
  contractId: string
  contractName: string
  contractEffectiveDate: Date
  contractExpirationDate: Date
  vendorItemNo: string
  description: string | null
  category: string | null
  unitPrice: number
  listPrice: number | null
  uom: string
  pricingEffectiveDate: Date | null
  pricingExpirationDate: Date | null
}

export function contractPriceInForceOn(
  price: Pick<POContractPrice, "pricingEffectiveDate" | "pricingExpirationDate">,
  date: Date,
): boolean {
  const t = date.getTime()
  if (price.pricingEffectiveDate && price.pricingEffectiveDate.getTime() > t) {
    return false
  }
  if (price.pricingExpirationDate && price.pricingExpirationDate.getTime() < t) {
    return false
  }
  return true
}

export async function loadPOContracts(
  db: Db,
  where: Prisma.ContractWhereInput,
): Promise<POContractOption[]> {
  return db.contract.findMany({
    where,
    select: { id: true, name: true, effectiveDate: true, expirationDate: true },
    orderBy: [{ effectiveDate: "desc" }, { id: "asc" }],
  })
}

export function toPOContractPrice(
  row: {
    id: string
    contractId: string
    vendorItemNo: string
    description: string | null
    category: string | null
    unitPrice: Prisma.Decimal | number
    listPrice: Prisma.Decimal | number | null
    uom: string
    effectiveDate?: Date | null
    expirationDate?: Date | null
  },
  contract: POContractOption,
): POContractPrice {
  return {
    pricingId: row.id,
    contractId: row.contractId,
    contractName: contract.name,
    contractEffectiveDate: contract.effectiveDate,
    contractExpirationDate: contract.expirationDate,
    vendorItemNo: row.vendorItemNo,
    description: row.description,
    category: row.category,
    unitPrice: Number(row.unitPrice),
    listPrice: row.listPrice == null ? null : Number(row.listPrice),
    uom: row.uom,
    pricingEffectiveDate: row.effectiveDate ?? null,
    pricingExpirationDate: row.expirationDate ?? null,
  }
}

export async function loadContractPricesBySku(
  db: Db,
  contracts: readonly POContractOption[],
  skus: readonly (string | null | undefined)[],
  onDate?: Date,
): Promise<Map<string, POContractPrice[]>> {
  const result = new Map<string, POContractPrice[]>()
  const keys = Array.from(
    new Set(skus.map((s) => normalizeSku(s)).filter((k) => k.length > 0)),
  )
  if (contracts.length === 0 || keys.length === 0) return result

  const contractById = new Map(contracts.map((c) => [c.id, c]))
  const contractIds = contracts.map((c) => c.id)
  const itemKey = skuKeySql(Prisma.sql`cp."vendorItemNo"`)
  const ids = await db.$queryRaw<{ id: string }[]>`
    SELECT cp.id
    FROM contract_pricing cp
    WHERE cp."contractId" IN (${Prisma.join(contractIds)})
      AND ${itemKey} IN (${Prisma.join(keys)})
  `
  if (ids.length === 0) return result

  const rows = await db.contractPricing.findMany({
    where: {
      id: { in: ids.map((r) => r.id) },
      contractId: { in: contractIds },
    },
    orderBy: [{ contractId: "asc" }, { id: "asc" }],
  })
  for (const row of rows) {
    const contract = contractById.get(row.contractId)
    if (!contract) continue
    const price = toPOContractPrice(row, contract)
    if (onDate && !contractPriceInForceOn(price, onDate)) continue
    const key = normalizeSku(row.vendorItemNo)
    const list = result.get(key) ?? []
    list.push(price)
    result.set(key, list)
  }
  for (const list of result.values()) list.sort(compareFirstMatch)
  return result
}

export function compareFirstMatch(
  a: Pick<POContractPrice, "pricingEffectiveDate" | "pricingId">,
  b: Pick<POContractPrice, "pricingEffectiveDate" | "pricingId">,
): number {
  const aTime = a.pricingEffectiveDate?.getTime() ?? null
  const bTime = b.pricingEffectiveDate?.getTime() ?? null
  if (aTime !== bTime) {
    if (aTime === null) return 1
    if (bTime === null) return -1
    return bTime - aTime
  }
  return a.pricingId < b.pricingId ? -1 : a.pricingId > b.pricingId ? 1 : 0
}

export interface POLineContractInput {
  vendorItemNo?: string | null
  sku?: string | null
  unitPrice: number
  contractId?: string | null
  poContractId?: string | null
}

export interface ResolvedPOLineContract {
  contractId: string | null
  isOffContract: boolean
  contractPrice: number | null
  ambiguousContractIds: string[]
}

export interface ResolvedPOContracts {
  lines: ResolvedPOLineContract[]
  summary: POContractSummary
}

export async function resolvePOLineContracts(
  db: Db,
  contractWhere: Prisma.ContractWhereInput,
  lines: readonly POLineContractInput[],
  orderDate: Date,
): Promise<ResolvedPOContracts> {
  const contracts = await loadPOContracts(db, contractWhere)
  const prices = await loadContractPricesBySku(
    db,
    contracts,
    lines.map((l) => poLineSkuKey(l)),
    orderDate,
  )
  const resolved = lines.map((line): ResolvedPOLineContract => {
    const key = poLineSkuKey(line)
    const pick = key
      ? pickLineContract(prices.get(key) ?? [], {
          contractId: line.contractId,
          poContractId: line.poContractId,
        })
      : { kind: "none" as const }
    if (pick.kind === "contract") {
      return {
        contractId: pick.candidate.contractId,
        isOffContract: false,
        contractPrice: pick.candidate.unitPrice,
        ambiguousContractIds: [],
      }
    }
    return {
      contractId: null,
      isOffContract: pick.kind === "none",
      contractPrice: null,
      ambiguousContractIds: pick.kind === "ambiguous" ? pick.contractIds : [],
    }
  })
  return { lines: resolved, summary: summarizePOContract(resolved) }
}

export async function loadStoredLineContractPrices(
  db: Db,
  lines: readonly {
    contractId: string | null
    vendorItemNo: string | null
    sku: string | null
  }[],
  orderDate: Date,
): Promise<(number | null)[]> {
  const contractIds = Array.from(
    new Set(lines.map((l) => l.contractId).filter((id): id is string => !!id)),
  )
  if (contractIds.length === 0) return lines.map(() => null)
  const contracts = await loadPOContracts(db, { id: { in: contractIds } })
  const prices = await loadContractPricesBySku(
    db,
    contracts,
    lines.map((l) => poLineSkuKey(l)),
    orderDate,
  )
  return lines.map((line) => {
    if (!line.contractId) return null
    const key = poLineSkuKey(line)
    const match = (prices.get(key) ?? []).find(
      (p) => p.contractId === line.contractId,
    )
    return match ? match.unitPrice : null
  })
}

export class AmbiguousPOLineContractError extends Error {
  constructor(itemNumbers: readonly string[]) {
    super(
      `Choose the contract for ${itemNumbers.join(", ")}: the item is priced on more than one contract in force on the order date.`,
    )
    this.name = "AmbiguousPOLineContractError"
  }
}

export function assertPOLinesUnambiguous(
  lines: readonly POLineContractInput[],
  resolved: readonly ResolvedPOLineContract[],
): void {
  const ambiguous = resolved.flatMap((r, i) =>
    r.ambiguousContractIds.length > 0
      ? [poLineSkuKey(lines[i]) || `line ${i + 1}`]
      : [],
  )
  if (ambiguous.length > 0) {
    throw new AmbiguousPOLineContractError(Array.from(new Set(ambiguous)))
  }
}
