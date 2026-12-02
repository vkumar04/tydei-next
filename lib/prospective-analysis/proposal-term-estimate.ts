import { resolveTierBy } from "@/lib/rebates/engine/shared/determine-tier"

export type ProposalRebateType = "percent" | "fixed" | "per_unit"

export type ProposalTargetType = "spend" | "volume" | "market_share"

export interface ProposalTermTierInput {
  min: number
  max?: number
  value: number
}

export interface ProposalTermEstimateInput {
  termType: string
  name?: string
  targetType?: string
  targetValue?: number
  rebatePercent?: number
  rebateType?: ProposalRebateType
  tiers?: ProposalTermTierInput[]
}

export interface ProposalTermEstimate {
  label: string
  termType: string
  rebate: number
  savings: number
  note: string
}

export interface ProposalTermsEstimateResult {
  perTerm: ProposalTermEstimate[]
  totalRebate: number
  totalSavings: number
}

export function defaultTargetTypeForTermType(
  termType: string,
): ProposalTargetType {
  switch (termType) {
    case "volume_rebate":
      return "volume"
    case "market_share_rebate":
      return "market_share"
    default:
      return "spend"
  }
}

const TARGET_TYPES: ProposalTargetType[] = ["spend", "volume", "market_share"]

function normalizeTargetType(
  term: ProposalTermEstimateInput,
): ProposalTargetType {
  const raw = term.targetType as ProposalTargetType | undefined
  return raw && TARGET_TYPES.includes(raw)
    ? raw
    : defaultTargetTypeForTermType(term.termType)
}

const fmtDollars = (n: number): string =>
  `$${Math.round(n).toLocaleString("en-US")}`

function fmtMetric(targetType: ProposalTargetType, n: number): string {
  if (targetType === "spend") return fmtDollars(n)
  if (targetType === "volume") return `${Math.round(n).toLocaleString("en-US")} units`
  return `${n}% share`
}

function payout(
  rebateType: ProposalRebateType,
  value: number,
  projectedSpend: number,
  projectedVolume: number,
): number {
  switch (rebateType) {
    case "fixed":
      return value
    case "per_unit":
      return value * projectedVolume
    case "percent":
      return projectedSpend * (value / 100)
  }
}

function payoutNote(
  rebateType: ProposalRebateType,
  value: number,
  projectedSpend: number,
  projectedVolume: number,
): string {
  switch (rebateType) {
    case "fixed":
      return `flat ${fmtDollars(value)}`
    case "per_unit":
      return `${fmtDollars(value)}/unit × ${Math.round(projectedVolume).toLocaleString("en-US")} units`
    case "percent":
      return `${value}% of ${fmtDollars(projectedSpend)} projected spend`
  }
}

function estimateTerm(
  term: ProposalTermEstimateInput,
  projectedSpend: number,
  projectedVolume: number,
): ProposalTermEstimate {
  const targetType = normalizeTargetType(term)
  const rebateType: ProposalRebateType = term.rebateType ?? "percent"
  const isPriceReduction = term.termType === "price_reduction"
  const isMarketShare = targetType === "market_share"
  const targetValue = term.targetValue ?? 0

  const metric = isMarketShare
    ? targetValue
    : targetType === "volume"
      ? projectedVolume
      : projectedSpend
  const metricNoun = isMarketShare
    ? "committed share"
    : targetType === "volume"
      ? "projected volume"
      : "projected spend"

  const tiers = (term.tiers ?? [])
    .filter((t) => Number.isFinite(t.min) && Number.isFinite(t.value))
    .slice()
    .sort((a, b) => a.min - b.min)

  let amount = 0
  let note: string

  if (tiers.length > 0) {
    const achievedTier = resolveTierBy(metric, tiers, (t) => t.min, "EXCLUSIVE")
    const achievedIdx = achievedTier ? tiers.indexOf(achievedTier) : -1
    if (achievedIdx >= 0) {
      const tier = tiers[achievedIdx]!
      amount = payout(rebateType, tier.value, projectedSpend, projectedVolume)
      note = `Tier ${achievedIdx + 1} of ${tiers.length} at ${fmtMetric(targetType, metric)} ${metricNoun} — ${payoutNote(rebateType, tier.value, projectedSpend, projectedVolume)}`
    } else {
      const first = tiers[0]!
      const wouldPay = payout(rebateType, first.value, projectedSpend, projectedVolume)
      note = `${fmtMetric(targetType, metric)} ${metricNoun} is below the first tier (${fmtMetric(targetType, first.min)}) — $0 now; would pay ${payoutNote(rebateType, first.value, projectedSpend, projectedVolume)} (≈ ${fmtDollars(wouldPay)}) once reached`
    }
  } else {
    const met = isMarketShare || metric >= targetValue
    if (met) {
      const value = term.rebatePercent ?? 0
      amount = payout(rebateType, value, projectedSpend, projectedVolume)
      note = payoutNote(rebateType, value, projectedSpend, projectedVolume)
    } else {
      const value = term.rebatePercent ?? 0
      const wouldPay = payout(rebateType, value, projectedSpend, projectedVolume)
      note = `${fmtMetric(targetType, metric)} ${metricNoun} is below the ${fmtMetric(targetType, targetValue)} target — $0 now; would pay ${payoutNote(rebateType, value, projectedSpend, projectedVolume)} (≈ ${fmtDollars(wouldPay)}) once reached`
    }
  }

  if (isMarketShare && amount > 0) {
    note += `; assumes the ${targetValue}% share commitment is met`
  }

  if (isPriceReduction) {
    return {
      label: term.name || "Price reduction",
      termType: term.termType,
      rebate: 0,
      savings: amount,
      note:
        amount > 0
          ? `Savings from reduced pricing (not a rebate) — ${note}`
          : note,
    }
  }

  return {
    label: term.name || term.termType.replace(/_/g, " "),
    termType: term.termType,
    rebate: amount,
    savings: 0,
    note,
  }
}

export function estimateProposalTerms(
  terms: ProposalTermEstimateInput[],
  projectedSpend: number,
  projectedVolume: number,
): ProposalTermsEstimateResult {
  const perTerm = terms.map((t) =>
    estimateTerm(t, projectedSpend, projectedVolume),
  )
  return {
    perTerm,
    totalRebate: perTerm.reduce((s, t) => s + t.rebate, 0),
    totalSavings: perTerm.reduce((s, t) => s + t.savings, 0),
  }
}
