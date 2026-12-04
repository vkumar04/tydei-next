import type { Prisma } from "@/lib/generated/prisma/client"
import { THRESHOLD_TERM_TYPES } from "@/lib/contracts/threshold-tier-payout"
import { contractAccrualFacilityIds } from "@/lib/contracts/contract-facility-scope"
import { loadTermOpenWindowSpend } from "@/lib/contracts/open-period-projection"
import { loadCarveOutSpendExclusion } from "@/lib/contracts/accrual-spend-filter"
import { loadOpenWindowMarketShare } from "@/lib/contracts/open-window-market-share"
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
      callerFacilityId: input.callerFacilityId,
      spendBasis: "accrual",
    })
    const windowShare =
      isMarketShare && openWindow.open
        ? await loadOpenWindowMarketShare({
            contract: c,
            term: t,
            facilityIds,
            periodStart: openWindow.periodStart,
            periodEnd: openWindow.periodEnd,
            asOf,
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
