const LEGACY_PAYOUT_WARNED = new Set<string>()

export function thresholdTierPayout(
  tier: { rebateValue: unknown; rebateType?: string | null },
  contractId: string,
  source: string,
): number {
  const raw = Number(tier.rebateValue ?? 0)
  if (tier.rebateType === "percent_of_spend") {
    const key = `${source}:${contractId}`
    if (!LEGACY_PAYOUT_WARNED.has(key)) {
      console.warn(
        `[${source}] contract ${contractId}: tier.rebateType=percent_of_spend on a threshold term — interpreting tier.rebateValue (${raw}) as percent-points × 100 for legacy compatibility. Backfill to fixed_rebate when possible.`,
      )
      LEGACY_PAYOUT_WARNED.add(key)
    }
    return raw * 100
  }
  return raw
}
