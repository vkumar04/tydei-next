import type { RebateTier } from "../types"

export function sortTiersAscending(tiers: RebateTier[]): RebateTier[] {
  return [...tiers].sort((a, b) => a.thresholdMin - b.thresholdMin)
}
