import { formatCurrency, formatNumber } from "@/lib/formatting"
import { isSpendDollarThresholdTermType } from "@/lib/contracts/tier-metric"
import {
  isPercentThreshold,
  NON_PERCENT_THRESHOLD_NOTE,
} from "@/lib/rebate-optimizer/threshold-opportunities"

export type ThresholdMetricUnit = "dollars" | "percent" | "units"

export const UNTRACKED_VOLUME_THRESHOLD_NOTE =
  "this term's tiers count units, which this view does not track. Check the term's tiers"

export function thresholdMetricUnit(termType: string): ThresholdMetricUnit {
  if (isSpendDollarThresholdTermType(termType)) return "dollars"
  if (termType === "market_share" || termType === "compliance_rebate") return "percent"
  return "units"
}

export function thresholdMetricName(termType: string): string {
  if (termType === "market_share") return "market share"
  if (termType === "compliance_rebate") return "compliance"
  if (thresholdMetricUnit(termType) === "units") return "volume"
  return "spend"
}

function formatPercentPoints(value: number): string {
  return Number.isFinite(value)
    ? value.toLocaleString("en-US", { maximumFractionDigits: 1 })
    : "0"
}

export function formatThresholdMetric(unit: ThresholdMetricUnit, value: number): string {
  if (unit === "dollars") return formatCurrency(value)
  if (unit === "percent") return `${formatPercentPoints(value)}%`
  return `${formatNumber(value)} units`
}

export function formatThresholdGap(unit: ThresholdMetricUnit, gap: number): string {
  const safe = Number.isFinite(gap) ? Math.max(0, gap) : 0
  if (unit === "dollars") return formatCurrency(safe)
  if (unit === "percent") return `${formatPercentPoints(safe)} pts`
  return `${formatNumber(safe)} units`
}

export function thresholdMetricNote(
  termType: string,
  thresholds: readonly number[],
): string | null {
  const unit = thresholdMetricUnit(termType)
  if (unit === "dollars") return null
  if (unit === "units") return UNTRACKED_VOLUME_THRESHOLD_NOTE
  return thresholds.every(isPercentThreshold) ? null : NON_PERCENT_THRESHOLD_NOTE
}

export function thresholdNoteSentence(note: string): string {
  return `No gap shown: ${note}.`
}
