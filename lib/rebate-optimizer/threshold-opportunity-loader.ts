import type { Prisma } from "@/lib/generated/prisma/client"
import { THRESHOLD_TERM_TYPES } from "@/lib/contracts/threshold-tier-payout"
import { contractAccrualFacilityIds } from "@/lib/contracts/contract-facility-scope"
import { contractVendorIds } from "@/lib/contracts/contract-vendor-ids"
import { thresholdTermCategoryNames } from "@/lib/contracts/cog-category-filter"
import { loadTermOpenWindowSpend } from "@/lib/contracts/open-period-projection"
import { loadCarveOutSpendExclusion } from "@/lib/contracts/accrual-spend-filter"
import { computePerPeriodMarketShare } from "@/lib/contracts/recompute/threshold"
import {
  buildThresholdOpportunity,
  type ThresholdOpportunity,
} from "@/lib/rebate-optimizer/threshold-opportunities"

export const thresholdOptimizerContractSelect = {
  id: true,
  name: true,
  facilityId: true,
  vendorId: true,
  additionalVendorIds: true,
  effectiveDate: true,
  expirationDate: true,
  complianceRate: true,
  currentMarketShare: true,
  vendor: { select: { name: true } },
  productCategory: { select: { name: true } },
  contractFacilities: { select: { facilityId: true } },
  terms: {
    where: {
      OR: [
        { termType: { in: THRESHOLD_TERM_TYPES }, tiers: { some: {} } },
        { termType: "carve_out" },
      ],
    },
    select: {
      id: true,
      termName: true,
      termType: true,
      evaluationPeriod: true,
      effectiveStart: true,
      effectiveEnd: true,
      appliesTo: true,
      categories: true,
      growthOnly: true,
      spendBaseline: true,
      tiers: {
        orderBy: { tierNumber: "asc" },
        select: {
          tierNumber: true,
          spendMin: true,
          rebateValue: true,
          rebateType: true,
        },
      },
    },
  },
} satisfies Prisma.ContractSelect

export type ThresholdOptimizerContract = Prisma.ContractGetPayload<{
  select: typeof thresholdOptimizerContractSelect
}>

export type CogCategoryUniverseLoader = (facilityIds: readonly string[]) => Promise<string[]>

async function openWindowMarketShare(input: {
  contract: ThresholdOptimizerContract
  term: ThresholdOptimizerContract["terms"][number]
  facilityIds: readonly string[]
  periodStart: string
  periodEnd: string
  asOf: Date
  carveOutExclusion: Awaited<ReturnType<typeof loadCarveOutSpendExclusion>>
}): Promise<number | null> {
  const vendorIds = contractVendorIds(input.contract)
  if (vendorIds.length === 0) return null
  const [window] = await computePerPeriodMarketShare({
    facilityId: input.facilityIds,
    vendorIds,
    scopedCategoryNames: thresholdTermCategoryNames(
      input.term,
      input.contract.productCategory?.name ?? null,
    ),
    windows: [
      {
        periodStart: new Date(input.periodStart),
        periodEnd: new Date(Math.min(new Date(input.periodEnd).getTime(), input.asOf.getTime())),
      },
    ],
    contractId: input.contract.id,
    carveOutExclusion: input.carveOutExclusion,
  })
  return window ? window.share : null
}

export async function loadContractThresholdOpportunities(input: {
  contract: ThresholdOptimizerContract
  callerFacilityId: string
  asOf: Date
  latestFeedDate: Date | null
  cogCategoryUniverse: CogCategoryUniverseLoader
}): Promise<ThresholdOpportunity[]> {
  const { contract: c, asOf } = input
  const facilityIds = contractAccrualFacilityIds(c, input.callerFacilityId)
  const thresholdTerms = c.terms.filter((t) => THRESHOLD_TERM_TYPES.includes(t.termType))
  if (thresholdTerms.length === 0) return []
  const hasMarketShare = thresholdTerms.some((t) => t.termType === "market_share")
  const [cogCategoryUniverse, carveOutExclusion] = await Promise.all([
    input.cogCategoryUniverse(facilityIds),
    hasMarketShare ? loadCarveOutSpendExclusion(c.id, c.terms) : Promise.resolve(null),
  ])
  const rows: ThresholdOpportunity[] = []
  for (const t of thresholdTerms) {
    const isMarketShare = t.termType === "market_share"
    const openWindow = await loadTermOpenWindowSpend({
      contract: c,
      term: t,
      facilityIds,
      cogCategoryUniverse,
      carveOutExclusion: isMarketShare ? carveOutExclusion : null,
      thresholdContractCategoryName: c.productCategory?.name ?? null,
      asOf,
    })
    const windowShare =
      isMarketShare && openWindow.open && openWindow.periodStart && openWindow.periodEnd
        ? await openWindowMarketShare({
            contract: c,
            term: t,
            facilityIds,
            periodStart: openWindow.periodStart,
            periodEnd: openWindow.periodEnd,
            asOf,
            carveOutExclusion,
          })
        : null
    const stored = isMarketShare ? c.currentMarketShare : c.complianceRate
    const metricValue = windowShare ?? (stored === null ? null : Number(stored))
    if (metricValue === null) continue
    const opp = buildThresholdOpportunity({
      contract: {
        id: c.id,
        name: c.name,
        vendorName: c.vendor.name,
        effectiveDate: c.effectiveDate,
        expirationDate: c.expirationDate,
      },
      term: t,
      metricValue,
      openWindow,
      asOf,
      latestFeedDate: input.latestFeedDate,
    })
    if (opp) rows.push(opp)
  }
  return rows
}
