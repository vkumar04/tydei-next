import { cache } from "react"
import { prisma } from "@/lib/db"
import { toEngineRebateUnits, type RebateMethodName } from "@/lib/rebates/calculate"
import type { RebateType } from "@/lib/generated/prisma/client"
import {
  hasSpendDollarTierLadder,
  isSpendDollarThresholdTermType,
  pickThresholdMetric,
} from "@/lib/contracts/tier-metric"
import { computeTierGap, laterTierGaps } from "@/lib/rebate-optimizer/engine"
import { sortTiersAscending } from "@/lib/rebates/engine/shared/sort-tiers"
import type { RebateTier, TierBoundaryRule } from "@/lib/rebates/engine/types"
import { inForceContractWhere } from "@/lib/contracts/lifecycle-status"
import { contractsOwnedByFacility } from "@/lib/actions/contracts-auth"
import { contractAccrualFacilityIds } from "@/lib/contracts/contract-facility-scope"
import { facilityCogCategoryUniverse } from "@/lib/contracts/cog-category-universe"
import { loadCarveOutSpendExclusion } from "@/lib/contracts/accrual-spend-filter"
import { loadOpenWindowMarketShare } from "@/lib/contracts/open-window-market-share"
import { paidShare } from "@/lib/contracts/accrual"
import { buildTermConfigs } from "@/lib/contracts/accrual-timeline/term-configs"
import {
  loadContractOpenPeriodProjection,
  loadTermOpenWindowSpend,
  openPeriodStepForTerm,
  openPeriodTermState,
  type ContractOpenPeriodProjection,
} from "@/lib/contracts/open-period-projection"
import { mapInBatchesSettled } from "@/lib/utils/map-in-batches"
import {
  whatIfPayableAtSpend,
  type OpportunityWhatIf,
  type TierDipNote,
} from "@/lib/rebate-optimizer/what-if"
import { pickPayableTierTarget } from "@/lib/contracts/open-period-payable"
import { fixedTierPayout } from "@/lib/rebates/engine/shared/fixed-tier"
import { isThresholdTermType } from "@/lib/contracts/threshold-tier-payout"
import {
  thresholdMetricName,
  thresholdMetricNote,
  thresholdMetricUnit,
  type ThresholdMetricUnit,
} from "@/lib/contracts/threshold-metric-display"

export interface RebateOpportunity {
  contractId: string
  contractName: string
  vendorName: string
  termId: string
  currentTier: number
  nextTier: number
  currentSpend: number
  thresholdUnit: ThresholdMetricUnit
  thresholdMetricName: string
  currentMetricValue: number
  thresholdNote: string | null
  nextTierThreshold: number
  spendGap: number
  projectedAdditionalRebate: number
  currentRebate: number
  percentToNextTier: number
  currentRebatePercent: number
  nextRebatePercent: number
  currentTierFixedAmount: number | null
  nextTierFixedAmount: number | null
  topTierRebatePercent: number
  topTierThreshold: number
  contractProjected: number | null
  whatIf: OpportunityWhatIf | null
  dip: TierDipNote | null
}

export const OPTIMIZER_PROJECTION_CONCURRENCY = 4

function toOptimizerTier(tier: {
  tierNumber: number
  tierName: string | null
  spendMin: { toString(): string }
  spendMax: { toString(): string } | null
  rebateType: RebateType
  rebateValue: { toString(): string }
}): RebateTier {
  const units = toEngineRebateUnits(tier.rebateValue, tier.rebateType)
  return {
    tierNumber: tier.tierNumber,
    tierName: tier.tierName,
    thresholdMin: Number(tier.spendMin),
    thresholdMax: tier.spendMax === null ? null : Number(tier.spendMax),
    rebateValue: units.rebateValue,
    fixedRebateAmount: units.fixedRebateAmount,
  }
}

function payableTierDollars(
  tier: RebateTier | null,
  spend: { qualifying: number; paying: number },
): number {
  if (!tier) return 0
  return (
    (tier.rebateValue * spend.paying) / 100 +
    fixedTierPayout(tier.fixedRebateAmount ?? 0, spend.qualifying)
  )
}

function termMethod(rebateMethod: string | null | undefined): RebateMethodName {
  return rebateMethod === "marginal" ? "marginal" : "cumulative"
}

function whatIfFromRebateTiers(
  tiers: readonly RebateTier[],
  method: RebateMethodName,
  share: number,
): OpportunityWhatIf {
  return {
    tiers: tiers.map((t) => ({
      tierNumber: t.tierNumber,
      spendMin: t.thresholdMin,
      rebateValue: t.rebateValue,
      fixedRebateAmount: t.fixedRebateAmount ?? null,
    })),
    method,
    share,
  }
}

export async function loadFacilityOptimizerContracts(
  facilityId: string,
  options: { withTieredTerm?: boolean; asOf?: Date } = {},
) {
  return prisma.contract.findMany({
    where: {
      ...contractsOwnedByFacility(facilityId),
      ...inForceContractWhere(options.asOf),
      ...(options.withTieredTerm ? { terms: { some: { tiers: { some: {} } } } } : {}),
    },
    include: {
      vendor: { select: { name: true } },
      productCategory: { select: { name: true } },
      contractFacilities: { select: { facilityId: true } },
      terms: {
        include: { tiers: { orderBy: { tierNumber: "asc" } } },
        orderBy: { createdAt: "asc" },
      },
    },
  })
}

export type OptimizerContract = Awaited<
  ReturnType<typeof loadFacilityOptimizerContracts>
>[number]

export interface OptimizerContractProjection {
  contract: OptimizerContract
  projection: ContractOpenPeriodProjection
}

export interface FacilityOptimizerProjections {
  asOf: Date
  contracts: OptimizerContractProjection[]
  failedContracts: OptimizerContract[]
}

const loadFacilityOptimizerProjectionsForRequest = cache(
  async (facilityId: string, asOfMs: number | null): Promise<FacilityOptimizerProjections> => {
    const asOf = asOfMs === null ? new Date() : new Date(asOfMs)
    const contracts = await loadFacilityOptimizerContracts(facilityId, {
      withTieredTerm: true,
      asOf,
    })
    const settled = await mapInBatchesSettled(
      contracts,
      OPTIMIZER_PROJECTION_CONCURRENCY,
      (contract) => loadContractOpenPeriodProjection(contract, facilityId, asOf, "accrual"),
    )
    const projected: OptimizerContractProjection[] = []
    const failedContracts: OptimizerContract[] = []
    for (const r of settled) {
      if (r.ok) {
        projected.push({ contract: r.item, projection: r.value })
        continue
      }
      console.error("[loadFacilityOptimizerProjections]", r.error, {
        facilityId,
        contractId: r.item.id,
      })
      failedContracts.push(r.item)
    }
    return { asOf, contracts: projected, failedContracts }
  },
)

export function loadFacilityOptimizerProjections(
  facilityId: string,
  asOf?: Date,
): Promise<FacilityOptimizerProjections> {
  return loadFacilityOptimizerProjectionsForRequest(facilityId, asOf ? asOf.getTime() : null)
}

export async function buildFacilityRebateOpportunities(
  facilityId: string,
  asOf?: Date,
): Promise<RebateOpportunity[]> {
  return rebateOpportunitiesFromProjections(
    facilityId,
    await loadFacilityOptimizerProjections(facilityId, asOf),
  )
}

export async function rebateOpportunitiesFromProjections(
  facilityId: string,
  loaded: FacilityOptimizerProjections,
): Promise<RebateOpportunity[]> {
  const now = loaded.asOf
  const opportunities: RebateOpportunity[] = []

  for (const { contract, projection } of loaded.contracts) {
    const optimizable = contract.terms.filter((t) => t.tiers.length >= 2)
    if (optimizable.length === 0) continue
    const facilityIds = contractAccrualFacilityIds(contract, facilityId)
    const needsWindowSpend = optimizable.some((t) => !hasSpendDollarTierLadder(t))
    const cogCategoryUniverse = needsWindowSpend
      ? await facilityCogCategoryUniverse(facilityIds)
      : []
    const carveOutExclusion = needsWindowSpend
      ? await loadCarveOutSpendExclusion(contract.id, contract.terms)
      : null

    for (const term of optimizable) {
      const tiers = sortTiersAscending(term.tiers.map(toOptimizerTier))
      const topTier = tiers[tiers.length - 1]!
      const base = {
        contractId: contract.id,
        contractName: contract.name,
        vendorName: contract.vendor.name,
        termId: term.id,
        topTierRebatePercent: topTier.rebateValue,
        topTierThreshold: topTier.thresholdMin,
        contractProjected: projection.headline,
        thresholdUnit: thresholdMetricUnit(term.termType),
        thresholdMetricName: thresholdMetricName(term.termType),
        thresholdNote: thresholdMetricNote(
          term.termType,
          tiers.map((t) => t.thresholdMin),
        ),
      }

      if (hasSpendDollarTierLadder(term)) {
        const state = openPeriodTermState(projection, term.id)
        if (!state) continue
        const [config] = buildTermConfigs([term])
        const step = openPeriodStepForTerm(term, state)
        const current = tiers.find((t) => t.tierNumber === step.currentTier) ?? null
        const next = step.nextTier
          ? (tiers.find((t) => t.tierNumber === step.nextTier!.tierNumber) ?? null)
          : null
        const nextThreshold = next?.thresholdMin ?? current?.thresholdMin ?? topTier.thresholdMin
        opportunities.push({
          ...base,
          currentTier: step.currentTier,
          nextTier: next?.tierNumber ?? step.currentTier,
          currentSpend: state.tierSpend,
          currentMetricValue: state.tierSpend,
          nextTierThreshold: nextThreshold,
          spendGap: next ? step.spendGap : 0,
          projectedAdditionalRebate: step.additional,
          currentRebate: state.projected,
          percentToNextTier:
            next && nextThreshold > 0
              ? Math.min(100, (state.tierSpend / nextThreshold) * 100)
              : 100,
          currentRebatePercent: current?.rebateValue ?? 0,
          nextRebatePercent: (next ?? current)?.rebateValue ?? 0,
          currentTierFixedAmount: current?.fixedRebateAmount ?? null,
          nextTierFixedAmount: (next ?? current)?.fixedRebateAmount ?? null,
          whatIf: {
            tiers: config!.tiers.map((t) => ({
              tierNumber: t.tierNumber,
              spendMin: Number(t.spendMin),
              rebateValue: Number(t.rebateValue),
              fixedRebateAmount:
                t.fixedRebateAmount === null || t.fixedRebateAmount === undefined
                  ? null
                  : Number(t.fixedRebateAmount),
            })),
            method: config!.method,
            share: state.share,
          },
          dip: step.dip,
        })
        continue
      }

      const spend = await loadTermOpenWindowSpend({
        contract,
        term,
        facilityIds,
        cogCategoryUniverse,
        carveOutExclusion,
        thresholdContractCategoryName: isThresholdTermType(term.termType)
          ? (contract.productCategory?.name ?? null)
          : undefined,
        asOf: now,
        callerFacilityId: facilityId,
        spendBasis: "accrual",
      })
      if (!spend.open) continue
      const windowShare =
        term.termType === "market_share"
          ? await loadOpenWindowMarketShare({
              contract,
              term,
              facilityIds,
              periodStart: spend.periodStart,
              periodEnd: spend.periodEnd,
              asOf: now,
            })
          : null
      const metric = pickThresholdMetric(term.termType, {
        currentSpend: spend.qualifying,
        currentMarketShare:
          windowShare ??
          (contract.currentMarketShare === null ? null : Number(contract.currentMarketShare)),
        complianceRate:
          contract.complianceRate === null ? null : Number(contract.complianceRate),
        currentVolume: null,
      })
      const whatIf = isSpendDollarThresholdTermType(term.termType)
        ? whatIfFromRebateTiers(
            tiers,
            termMethod(term.rebateMethod),
            paidShare(spend.qualifying, spend.paying),
          )
        : null
      const boundaryRule: TierBoundaryRule =
        term.boundaryRule === "inclusive" ? "INCLUSIVE" : "EXCLUSIVE"
      const gap = computeTierGap(metric, tiers, boundaryRule)
      const currentRebate = whatIf
        ? whatIfPayableAtSpend(whatIf, spend.qualifying).payable
        : payableTierDollars(gap.currentTier, spend)
      if (gap.nextTier === null) {
        const atTop = gap.currentTier ?? topTier
        opportunities.push({
          ...base,
          currentTier: atTop.tierNumber,
          nextTier: atTop.tierNumber,
          currentSpend: spend.qualifying,
          currentMetricValue: metric,
          nextTierThreshold: atTop.thresholdMin,
          spendGap: 0,
          projectedAdditionalRebate: 0,
          currentRebate,
          percentToNextTier: 100,
          currentRebatePercent: atTop.rebateValue,
          nextRebatePercent: atTop.rebateValue,
          currentTierFixedAmount: atTop.fixedRebateAmount ?? null,
          nextTierFixedAmount: atTop.fixedRebateAmount ?? null,
          whatIf,
          dip: null,
        })
        continue
      }
      const picked = pickPayableTierTarget(
        laterTierGaps(metric, tiers, boundaryRule).flatMap((g) =>
          g.nextTier === null
            ? []
            : [
                {
                  tier: g.nextTier,
                  threshold: g.nextTier.thresholdMin,
                  payable: whatIf
                    ? whatIfPayableAtSpend(whatIf, g.nextTier.thresholdMin).payable
                    : payableTierDollars(g.nextTier, spend),
                },
              ],
        ),
        currentRebate,
      )
      const targetTier = picked.target?.tier ?? gap.nextTier
      const nextThreshold = targetTier.thresholdMin
      opportunities.push({
        ...base,
        currentTier: gap.currentTier?.tierNumber ?? 0,
        nextTier: targetTier.tierNumber,
        currentSpend: spend.qualifying,
        currentMetricValue: metric,
        nextTierThreshold: nextThreshold,
        spendGap: Math.max(0, nextThreshold - metric),
        projectedAdditionalRebate: Math.max(0, (picked.target?.payable ?? currentRebate) - currentRebate),
        currentRebate,
        percentToNextTier:
          nextThreshold > 0 ? Math.min(100, (metric / nextThreshold) * 100) : 100,
        currentRebatePercent: gap.currentTier?.rebateValue ?? 0,
        nextRebatePercent: targetTier.rebateValue,
        currentTierFixedAmount: gap.currentTier?.fixedRebateAmount ?? null,
        nextTierFixedAmount: targetTier.fixedRebateAmount ?? null,
        whatIf,
        dip: picked.dip
          ? {
              tierNumber: picked.dip.tier.tierNumber,
              threshold: picked.dip.threshold,
              bandEnd: picked.dip.bandEnd,
              payable: picked.dip.payable,
              shortfall: picked.dip.shortfall,
            }
          : null,
      })
    }
  }

  return opportunities.sort(
    (a, b) => b.projectedAdditionalRebate - a.projectedAdditionalRebate,
  )
}
