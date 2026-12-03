import type { Surgeon } from "@/lib/case-costing/surgeon-derivation"

export interface PricedMarginCase {
  totalSpend: number
  totalReimbursement: number
}

export interface PricedCaseMargin {
  caseCount: number
  pricedCaseCount: number
  pricedSpend: number
  pricedReimbursement: number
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
  return {
    caseCount: cases.length,
    pricedCaseCount,
    pricedSpend,
    pricedReimbursement,
    marginPct:
      pricedReimbursement > 0
        ? ((pricedReimbursement - pricedSpend) / pricedReimbursement) * 100
        : null,
  }
}

export interface PricedMarginFields {
  pricedCaseCount: number
  pricedSpend: number
}

export type SurgeonScorecard = Surgeon & PricedMarginFields

export interface PricedCaseCoverage {
  pricedCaseCount: number
  caseCount: number
}

export function pricedCoverageLabel(pricedCaseCount: number, caseCount: number): string {
  return `${pricedCaseCount} of ${caseCount} case${caseCount === 1 ? "" : "s"} priced`
}
