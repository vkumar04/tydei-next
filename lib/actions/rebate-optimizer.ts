"use server"

import { prisma } from "@/lib/db"
import { requireFacility } from "@/lib/actions/auth"
import { requireCanMutate } from "@/lib/actions/auth-permissions"
import { serialize } from "@/lib/serialize"
import { toEngineRebateUnits } from "@/lib/rebates/calculate"
import type { RebateType } from "@/lib/generated/prisma/client"
import {
  isSpendDollarThresholdTermType,
  pickThresholdMetric,
} from "@/lib/contracts/tier-metric"
import {
  computeRebateUplift,
  computeTierGap,
} from "@/lib/rebate-optimizer/engine"
import {
  contractSpendFromMap,
  loadOptimizerSpendMap,
} from "@/lib/rebate-optimizer/load-spend-map"
import { sortTiersAscending } from "@/lib/rebates/engine/shared/sort-tiers"
import type {
  RebateTier,
  TierBoundaryRule,
  TierMethod,
} from "@/lib/rebates/engine/types"
import { onlySpendTargetAlerts } from "@/lib/alerts/spend-target-filter"
import { inForceContractWhere } from "@/lib/contracts/lifecycle-status"
import {
  contractOwnershipWhere,
  contractsOwnedByFacility,
} from "@/lib/actions/contracts-auth"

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
  // Charles 2026-04-25 v0-port Tier-2: ladder ceiling so the UI can
  // compute rebate utilization without an extra round-trip — actual
  // rebate at currentRebatePercent vs ceiling at topTierRebatePercent.
  topTierRebatePercent: number
  topTierThreshold: number
}

export interface SpendTarget {
  id: string
  contractId: string
  contractName: string
  targetSpend: number
  targetDate: string
  currentSpend: number
  percentComplete: number
}

// ─── Get Rebate Opportunities ────────────────────────────────────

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

function tierDollarsAtSpend(tier: RebateTier, spend: number): number {
  return (tier.rebateValue * spend) / 100 + (tier.fixedRebateAmount ?? 0)
}

export async function getRebateOpportunities(_facilityId?: string): Promise<RebateOpportunity[]> {
  const { facility } = await requireFacility()
  const facilityId = facility.id

  const contracts = await prisma.contract.findMany({
    where: {
      // Multi-facility scoping: include contracts that reach this
      // facility through the contractFacilities join table as well as
      // directly-attached ones. Without this, facilities whose seeded
      // contracts live only on the join get an empty optimizer.
      OR: [
        { facilityId },
        { contractFacilities: { some: { facilityId } } },
      ],
      ...inForceContractWhere(),
    },
    include: {
      vendor: { select: { name: true } },
      terms: {
        include: {
          tiers: { orderBy: { tierNumber: "asc" } },
        },
      },
    },
  })

  const spendMap = await loadOptimizerSpendMap(facilityId, contracts)

  const opportunities: RebateOpportunity[] = []

  for (const contract of contracts) {
    const currentSpend = contractSpendFromMap(spendMap, contract)
    const metricInputs = {
      currentSpend,
      currentMarketShare:
        contract.currentMarketShare === null ? null : Number(contract.currentMarketShare),
      complianceRate:
        contract.complianceRate === null ? null : Number(contract.complianceRate),
      currentVolume: null,
    }

    for (const term of contract.terms) {
      if (term.tiers.length < 2) continue

      const metric = pickThresholdMetric(term.termType, metricInputs)
      const boundaryRule: TierBoundaryRule =
        term.boundaryRule === "inclusive" ? "INCLUSIVE" : "EXCLUSIVE"
      const method: TierMethod =
        term.rebateMethod === "marginal" ? "MARGINAL" : "CUMULATIVE"
      const tiers = sortTiersAscending(term.tiers.map(toOptimizerTier))
      const topTier = tiers[tiers.length - 1]!
      const gap = computeTierGap(metric, tiers, boundaryRule)
      const spendBased = isSpendDollarThresholdTermType(term.termType)

      if (gap.nextTier === null) {
        const atTop = gap.currentTier ?? topTier
        const currentRebate = spendBased
          ? computeRebateUplift(currentSpend, 0, tiers, method, boundaryRule)
              .currentRebate
          : tierDollarsAtSpend(atTop, currentSpend)
        opportunities.push({
          contractId: contract.id,
          contractName: contract.name,
          vendorName: contract.vendor.name,
          currentTier: atTop.tierNumber,
          nextTier: atTop.tierNumber,
          currentSpend,
          nextTierThreshold: atTop.thresholdMin,
          spendGap: 0,
          projectedAdditionalRebate: 0,
          currentRebate,
          percentToNextTier: 100,
          currentRebatePercent: atTop.rebateValue,
          nextRebatePercent: atTop.rebateValue,
          topTierRebatePercent: atTop.rebateValue,
          topTierThreshold: atTop.thresholdMin,
        })
        continue
      }

      const nextThreshold = gap.nextTier.thresholdMin
      let currentRebate: number
      let projectedAdditionalRebate: number
      if (spendBased) {
        const uplift = computeRebateUplift(
          currentSpend,
          gap.spendNeeded,
          tiers,
          method,
          boundaryRule,
        )
        currentRebate = uplift.currentRebate
        projectedAdditionalRebate = uplift.additionalRebate
      } else {
        currentRebate = gap.currentTier
          ? tierDollarsAtSpend(gap.currentTier, currentSpend)
          : 0
        projectedAdditionalRebate = Math.max(
          0,
          tierDollarsAtSpend(gap.nextTier, currentSpend) - currentRebate,
        )
      }

      opportunities.push({
        contractId: contract.id,
        contractName: contract.name,
        vendorName: contract.vendor.name,
        currentTier: gap.currentTier?.tierNumber ?? 0,
        nextTier: gap.nextTier.tierNumber,
        currentSpend,
        nextTierThreshold: nextThreshold,
        spendGap: gap.spendNeeded,
        projectedAdditionalRebate,
        currentRebate,
        percentToNextTier:
          nextThreshold > 0
            ? Math.min(100, (metric / nextThreshold) * 100)
            : 100,
        currentRebatePercent: gap.currentTier?.rebateValue ?? 0,
        nextRebatePercent: gap.nextTier.rebateValue,
        topTierRebatePercent: topTier.rebateValue,
        topTierThreshold: topTier.thresholdMin,
      })
    }
  }

  return serialize(
    opportunities.sort(
      (a, b) => b.projectedAdditionalRebate - a.projectedAdditionalRebate,
    ),
  )
}

// ─── Set Spend Target ────────────────────────────────────────────

export async function setSpendTarget(input: {
  contractId: string
  facilityId?: string
  targetSpend: number
  targetDate: string
}): Promise<void> {
  const { facility } = await requireFacility()
  await requireCanMutate()

  const owned = await prisma.contract.findUnique({
    where: contractOwnershipWhere(input.contractId, facility.id),
    select: { id: true },
  })
  if (!owned) throw new Error("Contract not found")

  // Use Alert model to persist spend target as metadata (avoids schema migration)
  await prisma.alert.create({
    data: {
      portalType: "facility",
      alertType: "tier_threshold",
      title: `Spend target set`,
      description: `Target: $${input.targetSpend.toLocaleString()} by ${input.targetDate}`,
      severity: "low",
      status: "new_alert",
      contractId: owned.id,
      facilityId: facility.id,
      metadata: {
        type: "spend_target",
        targetSpend: input.targetSpend,
        targetDate: input.targetDate,
      },
    },
  })
}

// ─── Get Spend Targets ───────────────────────────────────────────

export async function getSpendTargets(_facilityId?: string): Promise<SpendTarget[]> {
  const { facility } = await requireFacility()

  // 2026-06-09 audit H5: match on the metadata discriminator in SQL and
  // WITHOUT a status constraint. Spend targets live in the Alert table
  // (schema-migration dodge, see setSpendTarget above); the previous
  // `status: "new_alert"` filter meant any alert-surface mark-read /
  // resolve / dismiss silently DELETED the target from this page. Alert
  // reads now exclude `metadata.type === "spend_target"` rows entirely
  // (lib/alerts/spend-target-filter.ts), and this reader is the inverse.
  const alerts = await prisma.alert.findMany({
    where: {
      facilityId: facility.id,
      alertType: "tier_threshold",
      ...onlySpendTargetAlerts(),
      contract: contractsOwnedByFacility(facility.id),
    },
    include: {
      contract: {
        select: {
          id: true,
          name: true,
          periods: {
            select: { totalSpend: true },
            orderBy: { periodEnd: "desc" },
            take: 4,
          },
        },
      },
    },
    orderBy: { createdAt: "desc" },
  })

  return serialize(alerts
    .filter((a) => {
      const meta = a.metadata as Record<string, unknown> | null
      return meta?.type === "spend_target" && a.contract
    })
    .map((a) => {
      const meta = a.metadata as Record<string, unknown>
      const currentSpend =
        a.contract?.periods.reduce((s, p) => s + Number(p.totalSpend), 0) ?? 0
      const targetSpend = Number(meta.targetSpend)

      return {
        id: a.id,
        contractId: a.contract!.id,
        contractName: a.contract!.name,
        targetSpend,
        targetDate: String(meta.targetDate),
        currentSpend,
        percentComplete:
          targetSpend > 0
            ? Math.min(100, (currentSpend / targetSpend) * 100)
            : 0,
      }
    }))
}
