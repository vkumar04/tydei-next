import { pricedCaseMargin, type PricedMarginCase } from "./priced-margin"

export interface SurgeonComparisonCase extends PricedMarginCase {
  surgeonName: string | null
  primaryCptCode: string | null
  complianceStatus: string | null
}

export interface SurgeonComparisonRow {
  surgeonId: string
  surgeonName: string
  totalCases: number
  pricedCases: number
  avgSpendPerCase: number
  avgMarginPerPricedCase: number | null
  marginPercent: number | null
  contractComplianceRate: number
}

export const UNKNOWN_SURGEON_LABEL = "Unknown Surgeon"

export function aggregateSurgeonComparison(
  cases: readonly SurgeonComparisonCase[],
  procedureCode: string,
): SurgeonComparisonRow[] {
  if (!procedureCode) return []
  const bySurgeon = new Map<string, SurgeonComparisonCase[]>()
  for (const c of cases) {
    if (c.primaryCptCode !== procedureCode) continue
    const key = c.surgeonName ?? UNKNOWN_SURGEON_LABEL
    const list = bySurgeon.get(key)
    if (list) list.push(c)
    else bySurgeon.set(key, [c])
  }
  return Array.from(bySurgeon.entries()).map(([name, list]) => {
    const priced = pricedCaseMargin(list)
    const totalSpend = list.reduce((s, c) => s + c.totalSpend, 0)
    const compliant = list.filter((c) => c.complianceStatus === "compliant").length
    return {
      surgeonId: name,
      surgeonName: name,
      totalCases: list.length,
      pricedCases: priced.pricedCaseCount,
      avgSpendPerCase: totalSpend / list.length,
      avgMarginPerPricedCase:
        priced.pricedCaseCount > 0 ? priced.pricedMargin / priced.pricedCaseCount : null,
      marginPercent: priced.marginPct,
      contractComplianceRate: (compliant / list.length) * 100,
    }
  })
}

export function procedureAvgMarginPerPricedCase(
  cases: readonly SurgeonComparisonCase[],
  procedureCode: string,
): number | null {
  const priced = pricedCaseMargin(cases.filter((c) => c.primaryCptCode === procedureCode))
  return priced.pricedCaseCount > 0 ? priced.pricedMargin / priced.pricedCaseCount : null
}

export interface VendorSwitchScenario {
  spendDiff: number
  annualSavings: number
  marginImprovement: number | null
}

export function vendorSwitchScenario(
  from: Pick<SurgeonComparisonRow, "avgSpendPerCase" | "totalCases" | "marginPercent">,
  to: Pick<SurgeonComparisonRow, "avgSpendPerCase" | "marginPercent">,
): VendorSwitchScenario {
  const spendDiff = from.avgSpendPerCase - to.avgSpendPerCase
  return {
    spendDiff,
    annualSavings: spendDiff * from.totalCases,
    marginImprovement:
      from.marginPercent === null || to.marginPercent === null
        ? null
        : to.marginPercent - from.marginPercent,
  }
}
