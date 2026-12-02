import type { RebateTier, TierBoundaryRule } from "../types"

export function resolveTierBy<T>(
  value: number,
  tiers: readonly T[],
  thresholdMinOf: (tier: T) => number,
  boundaryRule: TierBoundaryRule,
): T | null {
  const sorted = tiers
    .map((tier) => ({ tier, min: thresholdMinOf(tier) }))
    .sort((a, b) => a.min - b.min)
  let match: T | null = null
  for (const { tier, min } of sorted) {
    const meetsMin = boundaryRule === "INCLUSIVE" ? value > min : value >= min
    if (meetsMin) match = tier
  }
  return match
}

export function resolveTier<T extends { thresholdMin: number }>(
  value: number,
  tiers: readonly T[],
  boundaryRule: TierBoundaryRule,
): T | null {
  return resolveTierBy(value, tiers, (tier) => tier.thresholdMin, boundaryRule)
}

export function tierBracketUpperBound<T extends { thresholdMin: number }>(
  sortedTiers: readonly T[],
  index: number,
): number {
  const next = sortedTiers[index + 1]
  return next === undefined ? Infinity : next.thresholdMin
}

export function determineTier(
  value: number,
  tiers: RebateTier[],
  boundaryRule: TierBoundaryRule,
): RebateTier | null {
  return resolveTier(value, tiers, boundaryRule)
}
