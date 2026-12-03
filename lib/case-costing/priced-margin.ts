export interface PricedMarginCase {
  totalSpend: number
  totalReimbursement: number
}

export interface PricedCaseMargin {
  caseCount: number
  pricedCaseCount: number
  pricedSpend: number
  pricedReimbursement: number
  pricedMargin: number
  marginPct: number | null
}

export function isPricedCase(c: Pick<PricedMarginCase, "totalReimbursement">): boolean {
  return Number.isFinite(c.totalReimbursement) && c.totalReimbursement > 0
}

export function pricedCaseMargin(cases: readonly PricedMarginCase[]): PricedCaseMargin {
  let pricedCaseCount = 0
  let pricedSpend = 0
  let pricedReimbursement = 0
  for (const c of cases) {
    if (!isPricedCase(c)) continue
    pricedCaseCount += 1
    pricedSpend += c.totalSpend
    pricedReimbursement += c.totalReimbursement
  }
  const pricedMargin = pricedReimbursement - pricedSpend
  return {
    caseCount: cases.length,
    pricedCaseCount,
    pricedSpend,
    pricedReimbursement,
    pricedMargin,
    marginPct: pricedReimbursement > 0 ? (pricedMargin / pricedReimbursement) * 100 : null,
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
