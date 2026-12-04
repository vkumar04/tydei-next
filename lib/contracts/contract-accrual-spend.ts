import { prisma } from "@/lib/db"
import type { Prisma } from "@/lib/generated/prisma/client"
import { accrualSpendWhere, carveOutBasisWhere } from "@/lib/contracts/accrual-spend-filter"
import {
  buildUnionCategoryWhereClause,
  type CategoryScopedTermLike,
} from "@/lib/contracts/cog-category-filter"
import { facilityCogCategoryUniverse } from "@/lib/contracts/cog-category-universe"
import {
  cogFacilityWhere,
  contractAccrualFacilityIds,
  type ContractFacilityLinks,
} from "@/lib/contracts/contract-facility-scope"
import { contractVendorIds } from "@/lib/contracts/contract-vendor-ids"
import type { DailySpend, SpendWindow } from "@/lib/contracts/contract-matched-spend"

export interface AccrualSpendContract extends ContractFacilityLinks {
  id: string
  vendorId: string | null
  additionalVendorIds?: string[] | null
  terms: readonly CategoryScopedTermLike[]
}

const ACCRUAL_SPEND_BATCH = 4

async function accrualSpendWhereFor(
  contract: AccrualSpendContract,
  callerFacilityId: string,
  window: SpendWindow,
  universes: Map<string, Promise<string[]>>,
): Promise<Prisma.COGRecordWhereInput | null> {
  const facilityIds = contractAccrualFacilityIds(contract, callerFacilityId)
  const vendorIds = contractVendorIds(contract)
  if (facilityIds.length === 0 || vendorIds.length === 0) return null
  const key = [...facilityIds].sort().join(",")
  let universe = universes.get(key)
  if (!universe) {
    universe = facilityCogCategoryUniverse(facilityIds)
    universes.set(key, universe)
  }
  const categoryWhere = buildUnionCategoryWhereClause(
    contract.terms.map((t) => ({ appliesTo: t.appliesTo, categories: t.categories })),
    await universe,
  )
  return {
    ...cogFacilityWhere(facilityIds),
    ...accrualSpendWhere({ id: contract.id, vendorIds }),
    ...categoryWhere,
    ...(window.from || window.to
      ? {
          transactionDate: {
            ...(window.from ? { gte: window.from } : {}),
            ...(window.to ? { lte: window.to } : {}),
          },
        }
      : {}),
  }
}

async function inBatches<T>(items: readonly T[], fn: (item: T) => Promise<void>): Promise<void> {
  for (let i = 0; i < items.length; i += ACCRUAL_SPEND_BATCH) {
    await Promise.all(items.slice(i, i + ACCRUAL_SPEND_BATCH).map(fn))
  }
}

export async function loadContractsAccrualSpend(
  contracts: readonly AccrualSpendContract[],
  callerFacilityId: string,
  window: SpendWindow = {},
): Promise<Map<string, number>> {
  const out = new Map<string, number>()
  const universes = new Map<string, Promise<string[]>>()
  await inBatches(contracts, async (c) => {
    const where = await accrualSpendWhereFor(c, callerFacilityId, window, universes)
    if (!where) return
    const agg = await prisma.cOGRecord.aggregate({ where, _sum: { extendedPrice: true } })
    out.set(c.id, Number(agg._sum.extendedPrice ?? 0))
  })
  return out
}

export interface EarnedRateSpendContract extends AccrualSpendContract {
  terms: readonly (CategoryScopedTermLike & { termType: string })[]
}

export function isCarveOutOnlyContract(terms: readonly { termType: string }[]): boolean {
  return terms.length > 0 && terms.every((t) => t.termType === "carve_out")
}

function carveOutDailyWhere(
  contract: AccrualSpendContract,
  callerFacilityId: string,
  window: SpendWindow,
): Prisma.COGRecordWhereInput | null {
  const facilityIds = contractAccrualFacilityIds(contract, callerFacilityId)
  if (facilityIds.length === 0) return null
  return {
    ...cogFacilityWhere(facilityIds),
    ...carveOutBasisWhere(contract.id, contractVendorIds(contract)),
    ...(window.from || window.to
      ? {
          transactionDate: {
            ...(window.from ? { gte: window.from } : {}),
            ...(window.to ? { lte: window.to } : {}),
          },
        }
      : {}),
  }
}

export async function loadContractsRebateBasisDailySpend(
  contracts: readonly EarnedRateSpendContract[],
  callerFacilityId: string,
  window: SpendWindow,
): Promise<Map<string, DailySpend[]>> {
  const out = new Map<string, DailySpend[]>()
  const universes = new Map<string, Promise<string[]>>()
  await inBatches(contracts, async (c) => {
    const where = isCarveOutOnlyContract(c.terms)
      ? carveOutDailyWhere(c, callerFacilityId, window)
      : await accrualSpendWhereFor(c, callerFacilityId, window, universes)
    if (!where) return
    const rows = await prisma.cOGRecord.groupBy({
      by: ["transactionDate"],
      where,
      _sum: { extendedPrice: true },
    })
    out.set(
      c.id,
      rows.map((r) => ({ day: r.transactionDate, spend: Number(r._sum.extendedPrice ?? 0) })),
    )
  })
  return out
}

export async function loadContractsAccrualDailySpend(
  contracts: readonly AccrualSpendContract[],
  callerFacilityId: string,
  window: SpendWindow,
): Promise<Map<string, DailySpend[]>> {
  const out = new Map<string, DailySpend[]>()
  const universes = new Map<string, Promise<string[]>>()
  await inBatches(contracts, async (c) => {
    const where = await accrualSpendWhereFor(c, callerFacilityId, window, universes)
    if (!where) return
    const rows = await prisma.cOGRecord.groupBy({
      by: ["transactionDate"],
      where,
      _sum: { extendedPrice: true },
    })
    out.set(
      c.id,
      rows.map((r) => ({ day: r.transactionDate, spend: Number(r._sum.extendedPrice ?? 0) })),
    )
  })
  return out
}
