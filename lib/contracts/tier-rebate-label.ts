import type { RebateType } from "@/lib/generated/prisma/client"
import { formatCurrency, formatPercent } from "@/lib/formatting"

export function formatTierRebateLabel(
  rebateType: RebateType,
  rebateValue: number,
): string {
  if (rebateType === "percent_of_spend") {
    return formatPercent(rebateValue * 100)
  }
  return formatCurrency(rebateValue, true)
}

export function formatTierRebateUnitSuffix(rebateType: RebateType): string {
  switch (rebateType) {
    case "fixed_rebate":
      return "flat per period"
    case "fixed_rebate_per_unit":
      return "per unit"
    case "per_procedure_rebate":
      return "per procedure"
    case "percent_of_spend":
    default:
      return ""
  }
}

export function resolveOverlayTierRate(
  term:
    | {
        tiers: Array<{
          tierNumber: number
          rebateValue: unknown
          rebateType?: string | null
        }>
      }
    | null
    | undefined,
  tierAchieved: number,
): number {
  if (!term || tierAchieved <= 0) return 0
  const achieved = term.tiers.find((t) => t.tierNumber === tierAchieved)
  if (!achieved || achieved.rebateType !== "percent_of_spend") return 0
  return Number(achieved.rebateValue) * 100
}

export interface TierDollarAnnotationTier {
  tierNumber: number
  spendMin: number
  spendMax?: number | null
  rebateType: RebateType
  rebateValue: number
}

export function formatTierDollarAnnotation(
  tier: TierDollarAnnotationTier,
  currentSpend: number,
  currentTierNumber: number,
  isTopTier: boolean,
  rebateMethod: "cumulative" | "marginal" = "cumulative",
): string | null {
  if (tier.rebateType !== "percent_of_spend") {
    const suffix = formatTierRebateUnitSuffix(tier.rebateType)
    return suffix
      ? `${formatCurrency(tier.rebateValue, true)} ${suffix}`
      : null
  }

  if (currentTierNumber === 0) {
    const delta = Math.max(0, tier.spendMin - currentSpend)
    if (delta === 0) return null
    return `${formatCurrency(delta)} to unlock`
  }

  if (tier.tierNumber === currentTierNumber) {
    const projected = Math.max(0, currentSpend) * tier.rebateValue
    const rateLabel = formatPercent(tier.rebateValue * 100)
    if (isTopTier) {
      return `${rateLabel} top rate — projects ${formatCurrency(projected)} at current spend`
    }
    return `projects ${formatCurrency(projected)} (${rateLabel} of ${formatCurrency(currentSpend)})`
  }

  if (tier.tierNumber < currentTierNumber) {
    if (rebateMethod === "marginal") {
      const sliceMax = tier.spendMax ?? Number.POSITIVE_INFINITY
      const sliceTop = Math.min(Math.max(0, currentSpend), sliceMax)
      const sliceAmount = Math.max(0, sliceTop - tier.spendMin)
      const earned = sliceAmount * tier.rebateValue
      return `earned ${formatCurrency(earned)} on this slice`
    }
    return `achieved — superseded by tier ${currentTierNumber} rate`
  }

  const delta = Math.max(0, tier.spendMin - currentSpend)
  if (delta === 0) return null
  return `${formatCurrency(delta)} to unlock`
}
