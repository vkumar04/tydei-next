export const VENDOR_COMPLIANCE_CAP_PCT = 120

export interface ContractComplianceInput {
  spend12Mo: number
  annualTarget: number
}

export function computeContractCompliance(
  input: ContractComplianceInput,
): number | null {
  const target = Number(input.annualTarget)
  if (!Number.isFinite(target) || target <= 0) return null
  const pct = Math.min(
    (Number(input.spend12Mo) / target) * 100,
    VENDOR_COMPLIANCE_CAP_PCT,
  )
  return Math.round(pct * 10) / 10
}

export interface VendorComplianceInput {
  spend12Mo: number
  annualTargets: readonly number[]
}

export function computeVendorCompliance(
  input: VendorComplianceInput,
): number | null {
  const totalTarget = input.annualTargets.reduce((sum, t) => {
    const n = Number(t)
    return Number.isFinite(n) && n > 0 ? sum + n : sum
  }, 0)
  return computeContractCompliance({
    spend12Mo: input.spend12Mo,
    annualTarget: totalTarget,
  })
}
