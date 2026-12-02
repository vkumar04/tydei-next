import { loadFacilityOptimizerProjections } from "@/lib/rebate-optimizer/facility-opportunities"
import {
  openPeriodTermFor,
  openPeriodTermState,
} from "@/lib/contracts/open-period-projection"
import { toEngineRebateUnits } from "@/lib/rebates/calculate"
import type { RebateType } from "@/lib/generated/prisma/client"
import { contractAccrualFacilityIds } from "@/lib/contracts/contract-facility-scope"
import {
  latestFeedDateFor,
  loadFacilityFeedDates,
} from "@/lib/contracts/facility-feed-freshness"
import {
  MS_PER_DAY,
  tierReachClock,
  tierReachWindow,
  type TierReachWindow,
} from "@/lib/contracts/tier-reach"
import {
  buildRebateOpportunities,
  type DroppedContract,
  type RebateOpportunity,
  type RebateOpportunityContract,
  type RebateOpportunityTerm,
  type RebateTermKind,
} from "@/lib/rebate-optimizer/engine"
import {
  generateRebateAlerts,
  type ContractForAlert,
  type RebateAlert,
} from "@/lib/rebate-optimizer/alert-generator"
import type {
  RebateTier,
  TierBoundaryRule,
  TierMethod,
} from "@/lib/rebates/engine/types"

export interface RebateOptimizerEngineResult {
  opportunities: RebateOpportunity[]
  droppedContracts: DroppedContract[]
  rankedAlerts: RebateAlert[]
}

function mapTermKind(termType: string): RebateTermKind | null {
  if (termType === "spend_rebate") return "SPEND_REBATE"
  if (termType === "po_rebate") return "PO_REBATE"
  if (termType === "carve_out") return "CARVE_OUT"
  return null
}

function mapMethod(rebateMethod: string | null | undefined): TierMethod {
  return rebateMethod === "marginal" ? "MARGINAL" : "CUMULATIVE"
}

function mapBoundaryRule(rule: string | null | undefined): TierBoundaryRule {
  return rule === "inclusive" ? "INCLUSIVE" : "EXCLUSIVE"
}

interface PrismaTier {
  tierNumber: number
  tierName: string | null
  spendMin: unknown
  spendMax: unknown
  rebateValue: { toString(): string }
  rebateType: RebateType
}

function mapTier(row: PrismaTier): RebateTier {
  const max = row.spendMax === null || row.spendMax === undefined
    ? null
    : Number(row.spendMax)
  const units = toEngineRebateUnits(row.rebateValue, row.rebateType)
  return {
    tierNumber: row.tierNumber,
    tierName: row.tierName,
    thresholdMin: Number(row.spendMin),
    thresholdMax: max,
    rebateValue: units.rebateValue,
    fixedRebateAmount: units.fixedRebateAmount,
  }
}

export async function buildFacilityEngineOpportunities(
  facilityId: string,
  asOfOverride?: Date,
): Promise<RebateOptimizerEngineResult> {
  const { asOf, contracts, failedContracts } = await loadFacilityOptimizerProjections(
    facilityId,
    asOfOverride,
  )

  const spendEntries: Array<[string, number]> = []
  const reachWindowByContract = new Map<
    string,
    { window: TierReachWindow; facilityIds: string[] }
  >()
  const engineContracts: RebateOpportunityContract[] = []
  for (const { contract: c, projection } of contracts) {
    const spendTerm = openPeriodTermFor(
      c.terms,
      projection.terms,
      (t) => mapTermKind(t.termType) === "SPEND_REBATE" && t.tiers.length > 0,
    )
    const state = spendTerm ? openPeriodTermState(projection, spendTerm.id) : null
    if (state) {
      spendEntries.push([`contract:${c.id}`, state.tierSpend])
      reachWindowByContract.set(c.id, {
        window: tierReachWindow({
          periodStart: state.periodStart,
          periodEnd: state.periodEnd,
          contractEffectiveDate: c.effectiveDate,
          contractExpirationDate: c.expirationDate,
          termEffectiveStart: spendTerm?.effectiveStart,
          termEffectiveEnd: spendTerm?.effectiveEnd,
        }),
        facilityIds: contractAccrualFacilityIds(c, facilityId),
      })
    }
    const terms: RebateOpportunityTerm[] = c.terms
      .map((term): RebateOpportunityTerm | null => {
        const kind = mapTermKind(term.termType)
        if (kind === null) return null
        const isOpenPeriodTerm = term.id === spendTerm?.id
        return {
          termId: term.id,
          kind,
          method: mapMethod(term.rebateMethod),
          boundaryRule: isOpenPeriodTerm ? "EXCLUSIVE" : mapBoundaryRule(term.boundaryRule),
          tiers: term.tiers.map(mapTier),
          paidShare: isOpenPeriodTerm ? (state?.share ?? 1) : 1,
        }
      })
      .filter((t): t is RebateOpportunityTerm => t !== null)
    engineContracts.push({
      contractId: c.id,
      contractName: c.name,
      vendorId: c.vendorId,
      vendorName: c.vendor.name,
      endDate: c.expirationDate,
      terms,
      spendTermId: spendTerm?.id ?? null,
    })
  }

  const built = buildRebateOpportunities(
    engineContracts,
    new Map(spendEntries),
    { now: asOf },
  )
  const opportunities = built.opportunities
  const droppedContracts: DroppedContract[] = [
    ...built.droppedContracts,
    ...failedContracts.map((c) => ({
      contractId: c.id,
      contractName: c.name,
      vendorName: c.vendor.name,
      reason: "PROJECTION_FAILED" as const,
    })),
  ]

  const feedDates = await loadFacilityFeedDates(
    [...reachWindowByContract.values()].flatMap((r) => r.facilityIds),
    asOf,
  )
  const alertInputs: ContractForAlert[] = opportunities.map((opp) => {
    const reach = reachWindowByContract.get(opp.contractId)
    const clock = reach
      ? tierReachClock({
          window: reach.window,
          asOf,
          latestFeedDate: latestFeedDateFor(feedDates, reach.facilityIds),
        })
      : null
    return {
      id: opp.contractId,
      name: opp.contractName,
      vendorName: opp.vendorName,
      currentSpend: opp.currentSpend,
      currentTierName:
        opp.currentTierNumber !== null ? `Tier ${opp.currentTierNumber}` : null,
      nextTierName: `Tier ${opp.nextTierNumber}`,
      nextTierThreshold: opp.nextTierThreshold,
      additionalRebateIfReached: opp.additionalRebate,
      daysElapsedInPeriod: clock?.daysElapsed ?? 0,
      daysUntilPeriodEnd: reach
        ? (reach.window.end.getTime() - asOf.getTime()) / MS_PER_DAY
        : Number.POSITIVE_INFINITY,
      daysRemainingInData: clock?.daysRemaining,
      daysSinceData: clock ? clock.daysSinceData : 0,
    }
  })
  const rankedAlerts = generateRebateAlerts(alertInputs)

  return { opportunities, droppedContracts, rankedAlerts }
}
