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
  }
}

export async function loadContractPricesBySku(
  db: Db,
  contracts: readonly POContractOption[],
  skus: readonly (string | null | undefined)[],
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
    const key = normalizeSku(row.vendorItemNo)
    const list = result.get(key) ?? []
    list.push(toPOContractPrice(row, contract))
    result.set(key, list)
  }
  return result
}

export interface POLineContractInput {
  vendorItemNo?: string | null
  sku?: string | null
  unitPrice: number
  contractId?: string | null
}

export interface ResolvedPOLineContract {
  contractId: string | null
  isOffContract: boolean
  contractPrice: number | null
}

export interface ResolvedPOContracts {
  lines: ResolvedPOLineContract[]
  summary: POContractSummary
}

export async function resolvePOLineContracts(
  db: Db,
  contractWhere: Prisma.ContractWhereInput,
  lines: readonly POLineContractInput[],
): Promise<ResolvedPOContracts> {
  const contracts = await loadPOContracts(db, contractWhere)
  const prices = await loadContractPricesBySku(
    db,
    contracts,
    lines.map((l) => poLineSkuKey(l)),
  )
  const resolved = lines.map((line): ResolvedPOLineContract => {
    const key = poLineSkuKey(line)
    const picked = key ? pickLineContract(prices.get(key) ?? [], line) : null
    return {
      contractId: picked?.contractId ?? null,
      isOffContract: !picked,
      contractPrice: picked?.unitPrice ?? null,
    }
  })
  return { lines: resolved, summary: summarizePOContract(resolved) }
}
