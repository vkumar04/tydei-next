import { prisma } from "@/lib/db"
import { toEngineRebateUnits } from "@/lib/rebates/calculate"
import type { RebateType } from "@/lib/generated/prisma/client"
import {
  hasSpendDollarTierLadder,
  pickThresholdMetric,
} from "@/lib/contracts/tier-metric"
import { computeTierGap } from "@/lib/rebate-optimizer/engine"
import { sortTiersAscending } from "@/lib/rebates/engine/shared/sort-tiers"
import type { RebateTier, TierBoundaryRule } from "@/lib/rebates/engine/types"
import { inForceContractWhere } from "@/lib/contracts/lifecycle-status"
import { contractsOwnedByFacility } from "@/lib/actions/contracts-auth"
import { contractAccrualFacilityIds } from "@/lib/contracts/contract-facility-scope"
import { facilityCogCategoryUniverse } from "@/lib/contracts/cog-category-universe"
import { loadCarveOutSpendExclusion } from "@/lib/contracts/accrual-spend-filter"
import {
  loadContractOpenPeriodProjection,
  loadTermOpenWindowSpend,
  openPeriodStepForTerm,
  openPeriodTermState,
} from "@/lib/contracts/open-period-projection"

export interface RebateOpportunity {
  contractId: string
  contractName: string
  vendorName: string
  currentTier: number
  nextTier: number
  currentSpend: number
  nextTierThreshold: number
  spendGap: number
  projectedAdditionalRebate: number
  currentRebate: number
  percentToNextTier: number
  currentRebatePercent: number
  nextRebatePercent: number
  topTierRebatePercent: number
  topTierThreshold: number
  contractProjected: number | null
}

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

function payableTierDollars(tier: RebateTier | null, payingSpend: number): number {
  if (!tier) return 0
  return (tier.rebateValue * payingSpend) / 100 + (tier.fixedRebateAmount ?? 0)
}

export async function loadFacilityOptimizerContracts(
  facilityId: string,
  options: { withTieredTerm?: boolean } = {},
) {
  return prisma.contract.findMany({
    where: {
      ...contractsOwnedByFacility(facilityId),
      ...inForceContractWhere(),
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

export async function buildFacilityRebateOpportunities(
  facilityId: string,
  now: Date = new Date(),
): Promise<RebateOpportunity[]> {
  const contracts = await loadFacilityOptimizerContracts(facilityId)
  const opportunities: RebateOpportunity[] = []

  for (const contract of contracts) {
    const optimizable = contract.terms.filter((t) => t.tiers.length >= 2)
    if (optimizable.length === 0) continue
    const projection = await loadContractOpenPeriodProjection(contract, facilityId, now)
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
        topTierRebatePercent: topTier.rebateValue,
        topTierThreshold: topTier.thresholdMin,
        contractProjected: projection.headline,
      }

      if (hasSpendDollarTierLadder(term)) {
        const state = openPeriodTermState(projection, term.id) ?? {
          termId: term.id,
          periodStart: now.toISOString(),
          periodEnd: now.toISOString(),
          qualifyingSpend: 0,
          payingSpend: 0,
          tierSpend: 0,
          share: 0,
          tierAchieved: 0,
          rebatePercent: 0,
          projected: 0,
        }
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
        })
        continue
      }

      const spend = await loadTermOpenWindowSpend({
        contract,
        term,
        facilityIds,
        cogCategoryUniverse,
        carveOutExclusion,
        asOf: now,
      })
      const metric = pickThresholdMetric(term.termType, {
        currentSpend: spend.qualifying,
        currentMarketShare:
          contract.currentMarketShare === null ? null : Number(contract.currentMarketShare),
        complianceRate:
          contract.complianceRate === null ? null : Number(contract.complianceRate),
        currentVolume: null,
      })
      const boundaryRule: TierBoundaryRule =
        term.boundaryRule === "inclusive" ? "INCLUSIVE" : "EXCLUSIVE"
      const gap = computeTierGap(metric, tiers, boundaryRule)
      const currentRebate = payableTierDollars(gap.currentTier, spend.paying)
      if (gap.nextTier === null) {
        const atTop = gap.currentTier ?? topTier
        opportunities.push({
          ...base,
          currentTier: atTop.tierNumber,
          nextTier: atTop.tierNumber,
          currentSpend: spend.qualifying,
          nextTierThreshold: atTop.thresholdMin,
          spendGap: 0,
          projectedAdditionalRebate: 0,
          currentRebate,
          percentToNextTier: 100,
          currentRebatePercent: atTop.rebateValue,
          nextRebatePercent: atTop.rebateValue,
        })
        continue
      }
      const nextThreshold = gap.nextTier.thresholdMin
      opportunities.push({
        ...base,
        currentTier: gap.currentTier?.tierNumber ?? 0,
        nextTier: gap.nextTier.tierNumber,
        currentSpend: spend.qualifying,
        nextTierThreshold: nextThreshold,
        spendGap: gap.spendNeeded,
        projectedAdditionalRebate: Math.max(
          0,
          payableTierDollars(gap.nextTier, spend.paying) - currentRebate,
        ),
        currentRebate,
        percentToNextTier:
          nextThreshold > 0 ? Math.min(100, (metric / nextThreshold) * 100) : 100,
        currentRebatePercent: gap.currentTier?.rebateValue ?? 0,
        nextRebatePercent: gap.nextTier.rebateValue,
      })
    }
  }

  return opportunities.sort(
    (a, b) => b.projectedAdditionalRebate - a.projectedAdditionalRebate,
  )
}
