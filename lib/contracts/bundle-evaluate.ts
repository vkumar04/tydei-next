import {
  computeTieInAllOrNothing,
  computeTieInProportional,
  computeCrossVendorTieIn,
  meetsBundleMinimum,
  type TieInAllOrNothingResult,
  type TieInProportionalResult,
  type CrossVendorResult,
} from "@/lib/contracts/tie-in-compliance"

export type BundleComplianceMode = "all_or_nothing" | "proportional" | "cross_vendor"

export type BundleComplianceStatus = "compliant" | "partial" | "non_compliant"

export interface BundleMemberInput {
  memberId: string
  contractId: string | null
  vendorId: string | null
  contractName: string | null
  vendorName: string | null
  minimumSpend: number
  weightPercent: number
  rebateContribution: number | null
  currentSpend: number
  countsAllPurchases?: boolean
}

export interface BundleMemberStatus extends BundleMemberInput {
  label: string
  shortfall: number
  compliant: boolean
  rebate: number | null
}

export interface BundleRates {
  baseRate: number
  bonusRate: number | null
  acceleratorMultiplier: number | null
  facilityBonusRate: number | null
  facilityBonusRequirement?: "all_compliant" | "none"
}

export interface BundleStatusSummary {
  complianceStatus: BundleComplianceStatus
  totalSpend: number
  rebateEarned: number
  applicableRate: number | null
  overallCompliancePercent: number | null
  lostRebate: number | null
  facilityBonus: number | null
  membersBelowMinimum: number
}

export interface BundleEvaluation {
  complianceMode: BundleComplianceMode
  members: BundleMemberStatus[]
  summary: BundleStatusSummary
  allOrNothing?: TieInAllOrNothingResult
  proportional?: TieInProportionalResult
  crossVendor?: CrossVendorResult
}

const COMPLIANCE_EPSILON = 1e-9

function memberLabel(m: BundleMemberInput, index: number): string {
  return m.contractName ?? m.vendorName ?? `Member ${index + 1}`
}

export function evaluateBundle(
  mode: BundleComplianceMode,
  rates: BundleRates,
  inputs: readonly BundleMemberInput[],
): BundleEvaluation {
  const base = inputs.map((m, i) => {
    const shortfall = meetsBundleMinimum(m.currentSpend, m.minimumSpend)
      ? 0
      : m.minimumSpend - m.currentSpend
    const unsetProportionalMinimum = mode === "proportional" && !(m.minimumSpend > 0)
    return {
      ...m,
      label: memberLabel(m, i),
      shortfall,
      compliant:
        !unsetProportionalMinimum && meetsBundleMinimum(m.currentSpend, m.minimumSpend),
    }
  })
  const membersBelowMinimum = base.filter((m) => !m.compliant).length
  const compliantCount = base.length - membersBelowMinimum

  if (mode === "all_or_nothing") {
    const result = computeTieInAllOrNothing(
      base.map((m) => ({
        minimumSpend: m.minimumSpend,
        currentSpend: m.currentSpend,
      })),
      {
        baseRate: rates.baseRate,
        bonusRate: rates.bonusRate ?? undefined,
        acceleratorMultiplier: rates.acceleratorMultiplier ?? undefined,
      },
    )
    return {
      complianceMode: mode,
      members: base.map((m) => ({ ...m, rebate: null })),
      allOrNothing: result,
      summary: {
        complianceStatus: result.compliant ? "compliant" : "non_compliant",
        totalSpend: result.totalSpend,
        rebateEarned: result.rebateEarned,
        applicableRate: result.applicableRate,
        overallCompliancePercent: null,
        lostRebate: null,
        facilityBonus: null,
        membersBelowMinimum,
      },
    }
  }

  if (mode === "proportional") {
    const result = computeTieInProportional(
      base.map((m) => ({
        minimumSpend: m.minimumSpend,
        currentSpend: m.currentSpend,
        weight: m.weightPercent / 100,
      })),
      rates.baseRate,
    )
    return {
      complianceMode: mode,
      members: base.map((m) => ({ ...m, rebate: null })),
      proportional: result,
      summary: {
        complianceStatus:
          result.overallCompliance >= 1 - COMPLIANCE_EPSILON
            ? "compliant"
            : result.overallCompliance > COMPLIANCE_EPSILON
              ? "partial"
              : "non_compliant",
        totalSpend: result.totalSpend,
        rebateEarned: result.rebateEarned,
        applicableRate: result.effectiveRate,
        overallCompliancePercent: result.overallCompliance * 100,
        lostRebate: result.lostRebate,
        facilityBonus: null,
        membersBelowMinimum,
      },
    }
  }

  const result = computeCrossVendorTieIn(
    base.map((m) => ({
      vendorId: m.vendorId ?? m.memberId,
      vendorName: m.label,
      minimumSpend: m.minimumSpend,
      rebateContribution: m.rebateContribution ?? 0,
      currentSpend: m.currentSpend,
    })),
    {
      rate: rates.facilityBonusRate ?? 0,
      requirement:
        rates.facilityBonusRequirement ??
        (rates.facilityBonusRate != null ? "all_compliant" : "none"),
    },
  )
  return {
    complianceMode: mode,
    members: base.map((m, i) => ({ ...m, rebate: result.perVendor[i]?.rebate ?? 0 })),
    crossVendor: result,
    summary: {
      complianceStatus: result.allCompliant
        ? "compliant"
        : compliantCount > 0
          ? "partial"
          : "non_compliant",
      totalSpend: result.totalSpend,
      rebateEarned: result.totalRebate,
      applicableRate: null,
      overallCompliancePercent: null,
      lostRebate: null,
      facilityBonus: result.facilityBonus,
      membersBelowMinimum,
    },
  }
}
