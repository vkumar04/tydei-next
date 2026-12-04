export const LOW_COMPLIANCE_THRESHOLD = 80
export const FAIR_COMPLIANCE_THRESHOLD = 50

export type ComplianceBadgeVariant = "default" | "secondary" | "destructive"

export type ComplianceBand = "good" | "fair" | "poor"

export function complianceBand(percent: number): ComplianceBand {
  if (percent >= LOW_COMPLIANCE_THRESHOLD) return "good"
  if (percent >= FAIR_COMPLIANCE_THRESHOLD) return "fair"
  return "poor"
}

const BADGE_BY_BAND: Record<ComplianceBand, ComplianceBadgeVariant> = {
  good: "default",
  fair: "secondary",
  poor: "destructive",
}

export function complianceBadgeVariant(percent: number): ComplianceBadgeVariant {
  return BADGE_BY_BAND[complianceBand(percent)]
}

export interface CaseForCompliance {
  caseId: string
  supplies: Array<{
    vendorItemNo: string | null
    isOnContract: boolean
    extendedCost: number
  }>
}

export interface CaseComplianceResult {
  caseId: string
  totalSupplySpend: number
  onContractSpend: number
  offContractSpend: number
  compliancePercent: number
  suppliesTotal: number
  suppliesOnContract: number
}

export type CaseSupplyCompliance = Pick<
  CaseComplianceResult,
  "totalSupplySpend" | "onContractSpend" | "offContractSpend" | "compliancePercent"
>

export interface FacilityComplianceSummary {
  totalSupplySpend: number
  onContractSpend: number
  offContractSpend: number
  compliancePercent: number
  casesWithLowCompliance: number
}

export function computeCaseCompliance(
  cases: CaseForCompliance[],
): CaseComplianceResult[] {
  return cases.map((c) => {
    let onContractSpend = 0
    let offContractSpend = 0
    let suppliesOnContract = 0
    const suppliesTotal = c.supplies.length

    for (const s of c.supplies) {
      const cost = Number.isFinite(s.extendedCost) ? s.extendedCost : 0
      if (s.isOnContract) {
        onContractSpend += cost
        suppliesOnContract += 1
      } else {
        offContractSpend += cost
      }
    }

    const totalSupplySpend = onContractSpend + offContractSpend
    const compliancePercent =
      totalSupplySpend > 0 ? (onContractSpend / totalSupplySpend) * 100 : 0

    return {
      caseId: c.caseId,
      totalSupplySpend,
      onContractSpend,
      offContractSpend,
      compliancePercent,
      suppliesTotal,
      suppliesOnContract,
    }
  })
}

export function caseSupplyCompliance(
  supplies: CaseForCompliance["supplies"],
): CaseSupplyCompliance {
  const [result] = computeCaseCompliance([{ caseId: "", supplies }])
  return {
    totalSupplySpend: result!.totalSupplySpend,
    onContractSpend: result!.onContractSpend,
    offContractSpend: result!.offContractSpend,
    compliancePercent: result!.compliancePercent,
  }
}

export function summarizeFacilityCompliance(
  cases: readonly CaseSupplyCompliance[],
): FacilityComplianceSummary {
  let totalSupplySpend = 0
  let onContractSpend = 0
  let offContractSpend = 0
  let casesWithLowCompliance = 0

  for (const c of cases) {
    totalSupplySpend += c.totalSupplySpend
    onContractSpend += c.onContractSpend
    offContractSpend += c.offContractSpend
    if (c.compliancePercent < LOW_COMPLIANCE_THRESHOLD) {
      casesWithLowCompliance += 1
    }
  }

  const compliancePercent =
    totalSupplySpend > 0 ? (onContractSpend / totalSupplySpend) * 100 : 0

  return {
    totalSupplySpend,
    onContractSpend,
    offContractSpend,
    compliancePercent,
    casesWithLowCompliance,
  }
}

export function supplyCompliancePercent(
  cases: readonly CaseSupplyCompliance[],
): number | null {
  const summary = summarizeFacilityCompliance(cases)
  return summary.totalSupplySpend > 0 ? summary.compliancePercent : null
}

export function formatCompliancePercent(percent: number | null): string {
  return percent === null ? "—" : `${Math.round(percent)}%`
}
