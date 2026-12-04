import {
  reimbursementBasisKind,
  type ReimbursementBasis,
} from "./reimbursement-basis"

export interface PricedMarginCase {
  totalSpend: number
  totalReimbursement: number
  reimbursementBasis: ReimbursementBasis
}

export interface ReimbursementBasisSplit {
  caseCount: number
  pricedCaseCount: number
  pricedReimbursement: number
  pricedSpend: number
  contractedCaseCount: number
  contractedReimbursement: number
  contractedSpend: number
  contractedMargin: number
  contractedMarginPct: number | null
  estimatedCaseCount: number
  estimatedReimbursement: number
  estimatedSpend: number
  unpricedCaseCount: number
  unpricedSpend: number
}

export interface PricedCaseMargin {
  caseCount: number
  pricedCaseCount: number
  pricedSpend: number
  pricedReimbursement: number
  pricedMargin: number
  marginPct: number | null
  split: ReimbursementBasisSplit
}

export function isPricedCase(c: Pick<PricedMarginCase, "totalReimbursement">): boolean {
  return Number.isFinite(c.totalReimbursement) && c.totalReimbursement > 0
}

export function reimbursementBasisSplit(
  cases: readonly PricedMarginCase[],
): ReimbursementBasisSplit {
  let contractedCaseCount = 0
  let contractedReimbursement = 0
  let contractedSpend = 0
  let estimatedCaseCount = 0
  let estimatedReimbursement = 0
  let estimatedSpend = 0
  let unpricedCaseCount = 0
  let unpricedSpend = 0
  for (const c of cases) {
    const kind = reimbursementBasisKind(c.totalReimbursement, c.reimbursementBasis)
    if (kind === "contracted") {
      contractedCaseCount += 1
      contractedReimbursement += c.totalReimbursement
      contractedSpend += c.totalSpend
    } else if (kind === "estimated") {
      estimatedCaseCount += 1
      estimatedReimbursement += c.totalReimbursement
      estimatedSpend += c.totalSpend
    } else {
      unpricedCaseCount += 1
      unpricedSpend += c.totalSpend
    }
  }
  const contractedMargin = contractedReimbursement - contractedSpend
  return {
    caseCount: cases.length,
    pricedCaseCount: contractedCaseCount + estimatedCaseCount,
    pricedReimbursement: contractedReimbursement + estimatedReimbursement,
    pricedSpend: contractedSpend + estimatedSpend,
    contractedCaseCount,
    contractedReimbursement,
    contractedSpend,
    contractedMargin,
    contractedMarginPct:
      contractedReimbursement > 0 ? (contractedMargin / contractedReimbursement) * 100 : null,
    estimatedCaseCount,
    estimatedReimbursement,
    estimatedSpend,
    unpricedCaseCount,
    unpricedSpend,
  }
}

export type ReimbursementBasisCounts = Record<ReimbursementBasis, number>

export function reimbursementBasisCounts(
  cases: readonly Pick<PricedMarginCase, "totalReimbursement" | "reimbursementBasis">[],
): ReimbursementBasisCounts {
  const counts: ReimbursementBasisCounts = {
    stored: 0,
    linked: 0,
    name_matched: 0,
    pooled: 0,
    none: 0,
  }
  for (const c of cases) {
    counts[isPricedCase(c) ? c.reimbursementBasis : "none"] += 1
  }
  return counts
}

export function pricedCaseMargin(cases: readonly PricedMarginCase[]): PricedCaseMargin {
  const split = reimbursementBasisSplit(cases)
  const pricedMargin = split.pricedReimbursement - split.pricedSpend
  return {
    caseCount: split.caseCount,
    pricedCaseCount: split.pricedCaseCount,
    pricedSpend: split.pricedSpend,
    pricedReimbursement: split.pricedReimbursement,
    pricedMargin,
    marginPct:
      split.pricedReimbursement > 0 ? (pricedMargin / split.pricedReimbursement) * 100 : null,
    split,
  }
}

export function avgMarginPerPricedCase(
  margin: Pick<PricedCaseMargin, "pricedCaseCount" | "pricedMargin">,
): number | null {
  return margin.pricedCaseCount > 0 ? margin.pricedMargin / margin.pricedCaseCount : null
}

export function pricedCoverageLabel(pricedCaseCount: number, caseCount: number): string {
  return `${pricedCaseCount} of ${caseCount} case${caseCount === 1 ? "" : "s"} priced`
}

export function estimatedCoverageSuffix(estimatedCaseCount: number): string {
  return estimatedCaseCount > 0 ? ` · ${estimatedCaseCount} estimated` : ""
}

export const MIN_PRICED_CASES_FOR_SURGEON_MARGIN = 5

export function surgeonMarginShown(pricedCaseCount: number): boolean {
  return pricedCaseCount >= MIN_PRICED_CASES_FOR_SURGEON_MARGIN
}

export function surgeonMarginPct(
  marginPct: number | null,
  pricedCaseCount: number,
): number | null {
  return surgeonMarginShown(pricedCaseCount) ? marginPct : null
}

export function surgeonMarginWithheldNote(pricedCaseCount: number): string | null {
  if (pricedCaseCount === 0 || surgeonMarginShown(pricedCaseCount)) return null
  return `${pricedCaseCount} priced case${pricedCaseCount === 1 ? "" : "s"} · margin % shown from ${MIN_PRICED_CASES_FOR_SURGEON_MARGIN}`
}

export function formatPricedMarginPct(marginPct: number | null, decimals = 1): string {
  return marginPct === null ? "—" : `${marginPct.toFixed(decimals)}%`
}

export function hasEstimatedReimbursement(
  split: Pick<ReimbursementBasisSplit, "estimatedCaseCount">,
): boolean {
  return split.estimatedCaseCount > 0
}

export function formatBasisSplit(
  split: Pick<
    ReimbursementBasisSplit,
    "contractedReimbursement" | "estimatedReimbursement" | "estimatedCaseCount"
  >,
  formatAmount: (amount: number) => string,
): string | null {
  if (!hasEstimatedReimbursement(split)) return null
  return `${formatAmount(split.contractedReimbursement)} contracted · ${formatAmount(
    split.estimatedReimbursement,
  )} estimated`
}
