import type { ReimbursementBasis } from "./reimbursement-basis"

export interface PricedMarginCase {
  totalSpend: number
  totalReimbursement: number
  reimbursementBasis: ReimbursementBasis
}

export interface PricedCaseMargin {
  caseCount: number
  pricedCaseCount: number
  pricedSpend: number
  pricedReimbursement: number
  pricedMargin: number
  marginPct: number | null
  unpricedCaseCount: number
  unpricedSpend: number
}

export function isPricedCase(c: Pick<PricedMarginCase, "totalReimbursement">): boolean {
  return Number.isFinite(c.totalReimbursement) && c.totalReimbursement > 0
}

export type ReimbursementBasisCounts = Record<ReimbursementBasis, number>

export function reimbursementBasisCounts(
  cases: readonly Pick<PricedMarginCase, "totalReimbursement" | "reimbursementBasis">[],
): ReimbursementBasisCounts {
  const counts: ReimbursementBasisCounts = {
    stored: 0,
    linked: 0,
    name_matched: 0,
    none: 0,
  }
  for (const c of cases) {
    counts[isPricedCase(c) ? c.reimbursementBasis : "none"] += 1
  }
  return counts
}

export function pricedCaseMargin(cases: readonly PricedMarginCase[]): PricedCaseMargin {
  let pricedCaseCount = 0
  let pricedReimbursement = 0
  let pricedSpend = 0
  let unpricedCaseCount = 0
  let unpricedSpend = 0
  for (const c of cases) {
    if (isPricedCase(c)) {
      pricedCaseCount += 1
      pricedReimbursement += c.totalReimbursement
      pricedSpend += c.totalSpend
    } else {
      unpricedCaseCount += 1
      unpricedSpend += c.totalSpend
    }
  }
  const pricedMargin = pricedReimbursement - pricedSpend
  return {
    caseCount: cases.length,
    pricedCaseCount,
    pricedSpend,
    pricedReimbursement,
    pricedMargin,
    marginPct: pricedReimbursement > 0 ? (pricedMargin / pricedReimbursement) * 100 : null,
    unpricedCaseCount,
    unpricedSpend,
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

export function formatPricedMarginPct(marginPct: number | null, decimals = 1): string {
  return marginPct === null ? "—" : `${marginPct.toFixed(decimals)}%`
}
