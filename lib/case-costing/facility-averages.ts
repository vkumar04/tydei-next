import { pricedCaseMargin } from "./priced-margin"
import type { ReimbursementBasis } from "./reimbursement-basis"

export interface FacilityAverages {
  avgCaseCost: number
  avgPricedCaseCost: number | null
  avgReimbursementPerPricedCase: number | null
  avgMarginPct: number | null
  caseCount: number
  pricedCaseCount: number
  pricedReimbursement: number
  contractedReimbursement: number
  estimatedReimbursement: number
  estimatedCaseCount: number
  contractedMarginPct: number | null
  avgTimeInOrMinutes: number | null
}

export interface CaseForAverages {
  totalSpend: number
  totalReimbursement: number
  reimbursementBasis: ReimbursementBasis
  timeInOrMinutes?: number | null
}

export function computeFacilityAverages(input: {
  cases: CaseForAverages[]
}): FacilityAverages {
  const cases = input.cases
  const count = cases.length

  let totalSpend = 0
  let timeSum = 0
  let timeCount = 0

  for (const c of cases) {
    totalSpend += c.totalSpend
    if (c.timeInOrMinutes !== null && c.timeInOrMinutes !== undefined) {
      timeSum += c.timeInOrMinutes
      timeCount += 1
    }
  }

  const priced = pricedCaseMargin(cases)
  const anyPriced = priced.pricedCaseCount > 0

  return {
    avgCaseCost: count > 0 ? totalSpend / count : 0,
    avgPricedCaseCost: anyPriced ? priced.pricedSpend / priced.pricedCaseCount : null,
    avgReimbursementPerPricedCase: anyPriced
      ? priced.pricedReimbursement / priced.pricedCaseCount
      : null,
    avgMarginPct: priced.marginPct,
    caseCount: count,
    pricedCaseCount: priced.pricedCaseCount,
    pricedReimbursement: priced.pricedReimbursement,
    contractedReimbursement: priced.split.contractedReimbursement,
    estimatedReimbursement: priced.split.estimatedReimbursement,
    estimatedCaseCount: priced.split.estimatedCaseCount,
    contractedMarginPct: priced.split.contractedMarginPct,
    avgTimeInOrMinutes: timeCount > 0 ? timeSum / timeCount : null,
  }
}
