import type { BundleComplianceMode } from "@/lib/contracts/bundle-evaluate"

export interface BundleMemberDraft {
  contractId?: string | null
  vendorId?: string | null
  weightPercent?: number | null
  minimumSpend?: number | null
  rebateContribution?: number | null
}

export const BUNDLE_WEIGHT_TOTAL = 100
const WEIGHT_TOLERANCE = 0.01

export function bundleWeightTotal(members: readonly BundleMemberDraft[]): number {
  const cents = members.reduce(
    (sum, m) => sum + Math.round(Number(m.weightPercent ?? 0) * 100),
    0,
  )
  return cents / 100
}

export function validateBundleMembers(
  mode: BundleComplianceMode,
  members: readonly BundleMemberDraft[],
): string | null {
  if (members.length === 0) return "Add at least one member."

  if (mode === "cross_vendor") {
    const seen = new Set<string>()
    for (const [i, m] of members.entries()) {
      if (!m.vendorId) return `Member ${i + 1}: pick a vendor.`
      if (m.rebateContribution == null || Number.isNaN(m.rebateContribution)) {
        return `Member ${i + 1}: enter a rebate %.`
      }
      if (seen.has(m.vendorId)) {
        return "Each vendor can appear only once in a bundle."
      }
      seen.add(m.vendorId)
    }
    return null
  }

  const seen = new Set<string>()
  for (const [i, m] of members.entries()) {
    if (!m.contractId) return `Member ${i + 1}: pick a contract.`
    if (seen.has(m.contractId)) {
      return "Each contract can appear only once in a bundle."
    }
    seen.add(m.contractId)
  }

  if (mode === "proportional") {
    for (const [i, m] of members.entries()) {
      if (!(Number(m.minimumSpend ?? 0) > 0)) {
        return `Member ${i + 1}: proportional members need a minimum spend above $0.`
      }
    }
    const total = bundleWeightTotal(members)
    if (Math.abs(total - BUNDLE_WEIGHT_TOTAL) > WEIGHT_TOLERANCE) {
      return `Proportional weights must add up to 100% (currently ${total}%).`
    }
  }
  return null
}
