import type { VolumeRebateTermLike } from "@/lib/contracts/recompute/volume-shared"
import { resolveTier } from "@/lib/rebates/engine/shared/determine-tier"
import { buildAccrualWindows } from "@/lib/contracts/recompute/accrual-windows"
import { fixedTierPayout } from "@/lib/rebates/engine/shared/fixed-tier"

export interface NormalizedVolumeTier {
  tierNumber: number
  tierName: string | null
  thresholdMin: number
  thresholdMax: number | null
  rebateValue: number
  rebateType: string | null
}

export function normalizeVolumeTiers(
  tiers: VolumeRebateTermLike["tiers"],
): NormalizedVolumeTier[] {
  return tiers
    .map((t) => {
      const tVolMin = (t as unknown as { volumeMin?: number | null }).volumeMin
      const tVolMax = (t as unknown as { volumeMax?: number | null }).volumeMax
      const thresholdMin =
        tVolMin != null && Number.isFinite(Number(tVolMin))
          ? Number(tVolMin)
          : Number(t.spendMin ?? 0)
      const thresholdMax =
        tVolMax != null && Number.isFinite(Number(tVolMax))
          ? Number(tVolMax)
          : t.spendMax === null || t.spendMax === undefined
            ? null
            : Number(t.spendMax)
      return {
        tierNumber: t.tierNumber,
        tierName: t.tierName,
        thresholdMin,
        thresholdMax,
        rebateValue: Number(t.rebateValue ?? 0),
        rebateType: t.rebateType ?? null,
      }
    })
    .sort((a, b) => a.thresholdMin - b.thresholdMin)
}

export function selectAchievedVolumeTier(
  sortedTiers: NormalizedVolumeTier[],
  count: number,
): NormalizedVolumeTier | null {
  return resolveTier(count, sortedTiers, "EXCLUSIVE")
}

export interface PaidVolume {
  count: number
  spend: number
}

function unitShare(count: number, paid: PaidVolume): number {
  if (count <= 0) return 0
  return Math.min(1, Math.max(0, paid.count / count))
}

export function computeMarginalVolumeRebate(
  sortedTiers: readonly Pick<NormalizedVolumeTier, "thresholdMin" | "rebateValue" | "rebateType">[],
  count: number,
  spendSum: number,
  paid: PaidVolume = { count, spend: spendSum },
): number {
  if (count <= 0) return 0
  const share = unitShare(count, paid)
  let total = 0
  for (const [i, tier] of sortedTiers.entries()) {
    const upper = sortedTiers[i + 1]?.thresholdMin ?? Infinity
    const slice = Math.max(0, Math.min(count, upper) - tier.thresholdMin)
    if (slice <= 0) continue
    switch (tier.rebateType) {
      case "percent_of_spend":
        total += (slice / count) * paid.spend * tier.rebateValue
        break
      case "fixed_rebate":
        total += fixedTierPayout(tier.rebateValue, count)
        break
      case "fixed_rebate_per_unit":
      case "per_procedure_rebate":
      default:
        total += slice * share * tier.rebateValue
        break
    }
  }
  return total
}

export function computeVolumeTierRebate(
  sortedTiers: NormalizedVolumeTier[],
  count: number,
  spendSum: number,
  method: string | null = "cumulative",
  paidInput: PaidVolume = { count, spend: spendSum },
  baseline: number = 0,
): { achieved: NormalizedVolumeTier | null; rebateEarned: number } {
  let paid = paidInput
  if (baseline > 0) {
    const above = Math.max(0, count - baseline)
    paid = { count: count > 0 ? paid.count * (above / count) : 0, spend: paid.spend }
    count = above
  }
  const achieved = selectAchievedVolumeTier(sortedTiers, count)
  if (!achieved) return { achieved: null, rebateEarned: 0 }
  if (method === "marginal") {
    return {
      achieved,
      rebateEarned: computeMarginalVolumeRebate(sortedTiers, count, spendSum, paid),
    }
  }
  let rebate = 0
  switch (achieved.rebateType) {
    case "percent_of_spend":
      rebate = paid.spend * achieved.rebateValue
      break
    case "fixed_rebate":
      rebate = fixedTierPayout(achieved.rebateValue, count)
      break
    case "fixed_rebate_per_unit":
    case "per_procedure_rebate":
    default:
      rebate = paid.count * achieved.rebateValue
      break
  }
  return { achieved, rebateEarned: rebate }
}

export function currentOpenVolumeWindow(input: {
  contractEffectiveDate: Date
  contractExpirationDate: Date
  effectiveStart: Date | null
  effectiveEnd: Date | null
  evaluationPeriod: string | null
  today?: Date
}): { windowStart: Date; windowEnd: Date } | null {
  if (input.evaluationPeriod === "lifetime") return null
  const grid = buildAccrualWindows({
    contractEffectiveDate: input.contractEffectiveDate,
    contractExpirationDate: input.contractExpirationDate,
    effectiveStart: input.effectiveStart,
    effectiveEnd: input.effectiveEnd,
    evaluationPeriod: input.evaluationPeriod,
    asOf: input.today,
  })
  if (!grid?.openTail) return null
  return { windowStart: grid.openTail.periodStart, windowEnd: grid.openTail.periodEnd }
}
