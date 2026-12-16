import type { ContractPerfTier } from "@/components/vendor/performance/performance-types"

export function isTierAchieved(threshold: number, current: number): boolean {
  return threshold >= 0 && current >= threshold
}

export function performanceTierLabel(
  tier: { tierName: string | null; tierNumber: number },
  termName: string,
  ladderTermCount: number,
): string {
  const base = tier.tierName?.trim() || `Tier ${tier.tierNumber}`
  return ladderTermCount > 1 && termName.trim() ? `${base} · ${termName.trim()}` : base
}

export function aggregateTiersByName(
  contracts: ReadonlyArray<{ rebateTiers: readonly ContractPerfTier[] }>,
): ContractPerfTier[] {
  const grouped = new Map<
    string,
    { threshold: number; current: number; rateNum: number; rateDen: number }
  >()
  for (const contract of contracts) {
    const seen = new Set<string>()
    for (const t of contract.rebateTiers) {
      if (seen.has(t.tier)) continue
      seen.add(t.tier)
      const entry = grouped.get(t.tier) ?? { threshold: 0, current: 0, rateNum: 0, rateDen: 0 }
      entry.threshold += t.threshold
      entry.current += t.current
      entry.rateNum += t.rebateRate * (t.threshold || 1)
      entry.rateDen += t.threshold || 1
      grouped.set(t.tier, entry)
    }
  }
  return Array.from(grouped.entries()).map(([tier, v]) => ({
    tier,
    threshold: v.threshold,
    current: v.current,
    rebateRate: v.rateDen > 0 ? Math.round((v.rateNum / v.rateDen) * 100) / 100 : 0,
    achieved: isTierAchieved(v.threshold, v.current),
  }))
}
