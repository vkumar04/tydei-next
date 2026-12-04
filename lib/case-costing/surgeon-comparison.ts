import {
  avgMarginPerPricedCase,
  pricedCaseMargin,
  surgeonMarginPct,
  type PricedMarginCase,
} from "./priced-margin"
import { supplyCompliancePercent, type CaseSupplyCompliance } from "./compliance"

export interface SurgeonComparisonCase extends PricedMarginCase {
  surgeonName: string | null
  primaryCptCode: string | null
  supplyCompliance: CaseSupplyCompliance
}

export interface SurgeonComparisonRow {
  surgeonId: string
  surgeonName: string
  totalCases: number
  pricedCases: number
  estimatedCases: number
  avgSpendPerCase: number
  avgMarginPerPricedCase: number | null
  marginPercent: number | null
  contractedMarginPercent: number | null
  contractComplianceRate: number | null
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
    return {
      surgeonId: name,
      surgeonName: name,
      totalCases: list.length,
      pricedCases: priced.pricedCaseCount,
      estimatedCases: priced.split.estimatedCaseCount,
      avgSpendPerCase: totalSpend / list.length,
      avgMarginPerPricedCase: avgMarginPerPricedCase(priced),
      marginPercent: surgeonMarginPct(priced.marginPct, priced.pricedCaseCount),
      contractedMarginPercent: surgeonMarginPct(
        priced.split.contractedMarginPct,
        priced.pricedCaseCount,
      ),
      contractComplianceRate: supplyCompliancePercent(
        list.map((c) => c.supplyCompliance),
      ),
    }
  })
}

export function procedureAvgMarginPerPricedCase(
  cases: readonly SurgeonComparisonCase[],
  procedureCode: string,
): number | null {
  return avgMarginPerPricedCase(
    pricedCaseMargin(cases.filter((c) => c.primaryCptCode === procedureCode)),
  )
}

export interface VendorSwitchScenario {
  spendDiff: number
  savingsOverCases: number
  marginImprovement: number | null
}

export function vendorSwitchScenario(
  from: Pick<SurgeonComparisonRow, "avgSpendPerCase" | "totalCases" | "marginPercent">,
  to: Pick<SurgeonComparisonRow, "avgSpendPerCase" | "marginPercent">,
): VendorSwitchScenario {
  const spendDiff = from.avgSpendPerCase - to.avgSpendPerCase
  return {
    spendDiff,
    savingsOverCases: spendDiff * from.totalCases,
    marginImprovement:
      from.marginPercent === null || to.marginPercent === null
        ? null
        : to.marginPercent - from.marginPercent,
  }
}
