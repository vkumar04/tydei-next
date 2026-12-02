import type { Prisma } from "@/lib/generated/prisma/client"
import { prisma } from "@/lib/db"
import { contractVendorIds } from "@/lib/contracts/contract-vendor-ids"
import { computeRebateFromPrismaTiers } from "@/lib/rebates/calculate"

export const PERIODS_CONTRACT_SELECT = {
  id: true,
  vendorId: true,
  additionalVendorIds: true,
  facilityId: true,
  effectiveDate: true,
  expirationDate: true,
  terms: {
    select: {
      evaluationPeriod: true,
      appliesTo: true,
      categories: true,
      tiers: { orderBy: { tierNumber: "asc" as const } },
    },
    orderBy: { createdAt: "asc" as const },
  },
} as const

export type PeriodsContract = Prisma.ContractGetPayload<{
  select: typeof PERIODS_CONTRACT_SELECT
}>

export async function computeSyntheticContractPeriods(
  contract: PeriodsContract,
  facilityId: string,
  precomputedCogUniverse?: string[],
) {
  const { buildUnionCategoryWhereClause } = await import(
    "@/lib/contracts/cog-category-filter"
  )
  const termScopes = contract.terms.map((t) => ({
    appliesTo: t.appliesTo,
    categories: t.categories,
  }))
  let cogUniverse = precomputedCogUniverse
  if (cogUniverse === undefined) {
    const { facilityCogCategoryUniverse } = await import(
      "@/lib/contracts/cog-category-universe"
    )
    cogUniverse = await facilityCogCategoryUniverse(facilityId)
  }
  const unionCategoryWhere = buildUnionCategoryWhereClause(
    termScopes,
    cogUniverse,
  )
  const cogRows = await prisma.cOGRecord.findMany({
    where: {
      facilityId,
      vendorId: { in: contractVendorIds(contract) },
      transactionDate: {
        gte: new Date(contract.effectiveDate),
        lte: new Date(contract.expirationDate),
      },
      ...unionCategoryWhere,
    },
    select: { transactionDate: true, extendedPrice: true },
  })

  if (cogRows.length === 0) return []

  const monthBuckets = new Map<string, { start: Date; end: Date; spend: number }>()
  for (const row of cogRows) {
    if (!row.transactionDate) continue
    const d = new Date(row.transactionDate)
    const key = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`
    const existing = monthBuckets.get(key)
    if (existing) {
      existing.spend += Number(row.extendedPrice ?? 0)
    } else {
      const start = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1))
      const end = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0))
      monthBuckets.set(key, {
        start,
        end,
        spend: Number(row.extendedPrice ?? 0),
      })
    }
  }

  const tiers = contract.terms[0]?.tiers ?? []
  const evaluationPeriod = contract.terms[0]?.evaluationPeriod ?? "annual"
  const sortedKeys = Array.from(monthBuckets.keys()).sort()
  let cumulative = 0
  const synthetic = sortedKeys.map((key, idx) => {
    const bucket = monthBuckets.get(key)!
    cumulative += bucket.spend

    const tierSpend =
      evaluationPeriod === "monthly" ? bucket.spend : cumulative
    const tierAchieved = computeRebateFromPrismaTiers(tierSpend, tiers).tierAchieved

    return {
      id: `synthetic-${contract.id}-${key}`,
      contractId: contract.id,
      facilityId: contract.facilityId ?? facilityId,
      periodStart: bucket.start,
      periodEnd: bucket.end,
      totalSpend: bucket.spend,
      totalVolume: 0,
      rebateEarned: 0,
      rebateCollected: 0,
      paymentExpected: 0,
      paymentActual: 0,
      balanceExpected: 0,
      balanceActual: 0,
      tierAchieved,
      createdAt: new Date(),
      updatedAt: new Date(),
      _synthetic: true as const,
      _periodIndex: idx,
    }
  })

  return synthetic.reverse()
}
