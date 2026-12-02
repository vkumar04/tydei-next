import { resolveTierBy } from "@/lib/rebates/engine/shared/determine-tier"

export interface TierRow {
  tierNumber: number
  tierName?: string | null
  thresholdMin: number
  thresholdMax: number | null
  rebateValue: number
}

export interface TierProgressProjection {
  currentSpend: number
  currentTierName: string
  currentTierRate: number
  nextTierName: string | null
  nextTierThreshold: number | null
  spendNeeded: number
  nextTierRate: number | null
  additionalRebateIfReached: number | null
  projection: string | null
}

function tierLabel(tier: TierRow): string {
  return tier.tierName ?? `Tier ${tier.tierNumber}`
}

function formatDollars(amount: number): string {
  return Math.round(amount).toLocaleString("en-US")
}

export function computeTierProgressProjection(input: {
  currentSpend: number
  tiers: TierRow[]
  monthlySpendRate: number
}): TierProgressProjection {
  const { currentSpend, monthlySpendRate } = input

  if (input.tiers.length === 0) {
    return {
      currentSpend,
      currentTierName: "No tier",
      currentTierRate: 0,
      nextTierName: null,
      nextTierThreshold: null,
      spendNeeded: 0,
      nextTierRate: null,
      additionalRebateIfReached: null,
      projection: null,
    }
  }

  const tiers = [...input.tiers].sort(
    (a, b) => a.thresholdMin - b.thresholdMin,
  )

  const currentTier = resolveTierBy(
    currentSpend,
    tiers,
    (t) => t.thresholdMin,
    "EXCLUSIVE",
  )
  const currentIdx = currentTier ? tiers.indexOf(currentTier) : -1
  const nextTier =
    currentIdx + 1 < tiers.length ? tiers[currentIdx + 1] : null

  const currentTierName = currentTier ? tierLabel(currentTier) : "Below Tier 1"
  const currentTierRate = currentTier ? currentTier.rebateValue : 0

  if (!nextTier) {
    return {
      currentSpend,
      currentTierName,
      currentTierRate,
      nextTierName: null,
      nextTierThreshold: null,
      spendNeeded: 0,
      nextTierRate: null,
      additionalRebateIfReached: null,
      projection: null,
    }
  }

  const spendNeededRaw = nextTier.thresholdMin - currentSpend
  const spendNeeded = Math.max(0, spendNeededRaw)

  const rateDelta = nextTier.rebateValue - currentTierRate
  const additionalRebateIfReached = (spendNeeded * rateDelta) / 100

  let projection: string | null = null
  if (monthlySpendRate > 0) {
    const monthsToReach = spendNeeded / monthlySpendRate
    projection = `At current monthly rate of $${formatDollars(
      monthlySpendRate,
    )}, ${tierLabel(nextTier)} reached in ${monthsToReach.toFixed(1)} months`
  }

  return {
    currentSpend,
    currentTierName,
    currentTierRate,
    nextTierName: tierLabel(nextTier),
    nextTierThreshold: nextTier.thresholdMin,
    spendNeeded,
    nextTierRate: nextTier.rebateValue,
    additionalRebateIfReached,
    projection,
  }
}
