import type { RebateType } from "@/lib/generated/prisma/client"
import { calculateCumulativeRebate } from "@/lib/rebates/engine/shared/cumulative"
import { resolveTierBy } from "@/lib/rebates/engine/shared/determine-tier"
import { calculateMarginalRebate } from "@/lib/rebates/engine/shared/marginal"
import { fixedTierPayout } from "@/lib/rebates/engine/shared/fixed-tier"
import type { RebateTier } from "@/lib/rebates/engine/types"

export type RebateMethodName = "cumulative" | "marginal"

export interface TierLike {
  tierNumber: number
  tierName?: string | null
  spendMin: number | string | { toString(): string }
  spendMax?: number | string | { toString(): string } | null
  rebateValue: number | string | { toString(): string }
  fixedRebateAmount?: number | null
}

export interface RebateEngineResult {
  tierAchieved: number
  rebatePercent: number
  rebateEarned: number
}

function asNumber(v: unknown): number {
  return typeof v === "number" ? v : Number(v)
}

function toRebateTier(t: TierLike): RebateTier {
  return {
    tierNumber: t.tierNumber,
    tierName: t.tierName ?? null,
    thresholdMin: asNumber(t.spendMin),
    thresholdMax:
      t.spendMax === null || t.spendMax === undefined
        ? null
        : asNumber(t.spendMax),
    rebateValue: asNumber(t.rebateValue),
    fixedRebateAmount:
      t.fixedRebateAmount === null || t.fixedRebateAmount === undefined
        ? null
        : Number(t.fixedRebateAmount),
  }
}

function dedupTiers(tiers: TierLike[]): RebateTier[] {
  const converted = tiers
    .map(toRebateTier)
    .sort((a, b) => {
      const d = a.thresholdMin - b.thresholdMin
      if (d !== 0) return d
      return a.tierNumber - b.tierNumber
    })
  const out: RebateTier[] = []
  let lastMin: number | null = null
  for (const t of converted) {
    if (lastMin !== null && t.thresholdMin === lastMin) continue
    out.push(t)
    lastMin = t.thresholdMin
  }
  return out
}

export function calculateCumulative(
  spend: number,
  tiers: TierLike[],
): RebateEngineResult {
  if (tiers.length === 0) {
    return { tierAchieved: 0, rebatePercent: 0, rebateEarned: 0 }
  }
  const { rebate, tier } = calculateCumulativeRebate(
    spend,
    dedupTiers(tiers),
    "EXCLUSIVE",
  )
  if (!tier) {
    return { tierAchieved: 0, rebatePercent: 0, rebateEarned: 0 }
  }
  return {
    tierAchieved: tier.tierNumber,
    rebatePercent: tier.rebateValue,
    rebateEarned: rebate,
  }
}

export function calculateMarginal(
  spend: number,
  tiers: TierLike[],
): RebateEngineResult {
  if (tiers.length === 0) {
    return { tierAchieved: 0, rebatePercent: 0, rebateEarned: 0 }
  }
  const deduped = dedupTiers(tiers)
  if (deduped.length === 0) {
    return { tierAchieved: 0, rebatePercent: 0, rebateEarned: 0 }
  }
  const lowestMin = deduped[0]!.thresholdMin
  if (spend < lowestMin) {
    return { tierAchieved: 0, rebatePercent: 0, rebateEarned: 0 }
  }
  const { totalRebate, brackets } = calculateMarginalRebate(
    spend,
    deduped,
    "EXCLUSIVE",
  )
  if (brackets.length === 0) {
    return { tierAchieved: 0, rebatePercent: 0, rebateEarned: 0 }
  }
  const last = brackets[brackets.length - 1]!
  return {
    tierAchieved: last.tierNumber,
    rebatePercent: last.bracketRate,
    rebateEarned: totalRebate,
  }
}

export function calculateRebate(
  spend: number,
  tiers: TierLike[],
  method: RebateMethodName = "cumulative",
): RebateEngineResult {
  return method === "marginal"
    ? calculateMarginal(spend, tiers)
    : calculateCumulative(spend, tiers)
}

export interface TierInput {
  tierNumber: number
  spendMin: number | string | { toString(): string }
  spendMax?: number | string | { toString(): string } | null
  rebateValue: number | string | { toString(): string }
}

export interface RebateResult {
  tierAchieved: number
  rebatePercent: number
  rebateEarned: number
  rebateCollected: number
}

export const DEFAULT_COLLECTION_RATE = 0.8

export function scaleRebateValueForEngine(
  rebateValue: number | string | { toString(): string },
  rebateType: RebateType,
): number {
  const raw = Number(rebateValue)
  return rebateType === "percent_of_spend" ? raw * 100 : raw
}

export interface EngineRebateUnits {
  rebateValue: number
  fixedRebateAmount: number | null
}

export function toEngineRebateUnits(
  rebateValue: number | string | { toString(): string },
  rebateType: RebateType,
): EngineRebateUnits {
  if (rebateType === "fixed_rebate") {
    return { rebateValue: 0, fixedRebateAmount: Number(rebateValue) }
  }
  if (
    rebateType === "fixed_rebate_per_unit" ||
    rebateType === "per_procedure_rebate"
  ) {
    return { rebateValue: 0, fixedRebateAmount: null }
  }
  return {
    rebateValue: scaleRebateValueForEngine(rebateValue, rebateType),
    fixedRebateAmount: null,
  }
}

export function applyTiers(
  spend: number,
  tiers: TierInput[],
): { tierAchieved: number; rebatePercent: number } {
  const r = calculateRebate(spend, tiers as TierLike[], "cumulative")
  return { tierAchieved: r.tierAchieved, rebatePercent: r.rebatePercent }
}

export function computeRebate(
  spend: number,
  tiers: TierInput[],
  opts: { collectionRate?: number; method?: RebateMethodName } = {},
): RebateResult {
  const method = opts.method ?? "cumulative"
  const { tierAchieved, rebatePercent, rebateEarned } = calculateRebate(
    spend,
    tiers as TierLike[],
    method,
  )
  const rebateCollected =
    rebateEarned * (opts.collectionRate ?? DEFAULT_COLLECTION_RATE)

  return {
    tierAchieved,
    rebatePercent,
    rebateEarned,
    rebateCollected,
  }
}

export interface PrismaTierLike {
  tierNumber: number
  spendMin: number | string | { toString(): string }
  spendMax?: number | string | { toString(): string } | null
  rebateValue: number | string | { toString(): string }
  rebateType: RebateType
}

export function computeRebateFromPrismaTiers(
  spend: number,
  tiers: readonly PrismaTierLike[],
  opts?: { collectionRate?: number; method?: RebateMethodName },
): RebateResult {
  if (tiers.length === 0) {
    return {
      tierAchieved: 0,
      rebatePercent: 0,
      rebateEarned: 0,
      rebateCollected: 0,
    }
  }

  const sortedTiers = [...tiers].sort(
    (a, b) => Number(a.spendMin) - Number(b.spendMin),
  )
  const applicable = resolveTierBy(
    spend,
    sortedTiers,
    (tier) => Number(tier.spendMin),
    "EXCLUSIVE",
  )
  if (!applicable) {
    return {
      tierAchieved: 0,
      rebatePercent: 0,
      rebateEarned: 0,
      rebateCollected: 0,
    }
  }

  const collectionRate = opts?.collectionRate ?? DEFAULT_COLLECTION_RATE

  switch (applicable.rebateType) {
    case "percent_of_spend": {
      const scaled: TierInput[] = sortedTiers.map((t) => ({
        tierNumber: t.tierNumber,
        spendMin: t.spendMin,
        spendMax: t.spendMax,
        rebateValue:
          t.rebateType === "percent_of_spend"
            ? scaleRebateValueForEngine(t.rebateValue, t.rebateType)
            : 0,
      }))
      return computeRebate(spend, scaled, opts)
    }
    case "fixed_rebate": {
      const rebateEarned = fixedTierPayout(Number(applicable.rebateValue), spend)
      return {
        tierAchieved: applicable.tierNumber,
        rebatePercent: 0,
        rebateEarned,
        rebateCollected: rebateEarned * collectionRate,
      }
    }
    case "fixed_rebate_per_unit":
    case "per_procedure_rebate":
    default:
      return {
        tierAchieved: applicable.tierNumber,
        rebatePercent: 0,
        rebateEarned: 0,
        rebateCollected: 0,
      }
  }
}
