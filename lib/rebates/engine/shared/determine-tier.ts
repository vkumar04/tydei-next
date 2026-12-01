import type { RebateTier, TierBoundaryRule } from "../types"

/**
 * Find the highest qualifying tier for a given value.
 *
 * ─── Boundary semantics — IMPORTANT NAMING NOTE ──────────────────
 * Charles audit deferred-fix: the boundary-rule names are INVERTED
 * from the standard math-interval reading. In this engine:
 *   - "INCLUSIVE" means tier 2 starts ABOVE its thresholdMin
 *     (the boundary is INCLUDED in the *lower* tier).
 *   - "EXCLUSIVE" means tier 2 starts AT its thresholdMin
 *     (the boundary is EXCLUDED from the lower tier and goes to the
 *     upper one).
 * Most contract-engineer readers expect the opposite. Every current
 * caller passes "EXCLUSIVE" so the practical impact is zero, but
 * future contributors should NOT assume math-textbook semantics
 * here. Renaming would be a breaking schema change
 * (Contract.boundaryRule string values in production DBs).
 *
 * Worked example: value = $50,000, tier 2 thresholdMin = $50,000
 *   - INCLUSIVE → tier 1 (tier 2 starts ABOVE $50k)
 *   - EXCLUSIVE → tier 2 (tier 2 starts AT $50k)
 *
 * Returns null when no tier qualifies (value < lowest thresholdMin).
 */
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
