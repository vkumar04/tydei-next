import type { BundleComputeResult } from "@/lib/contracts/bundle-compute"
import { meetsBundleMinimum } from "@/lib/contracts/tie-in-compliance"

export interface BundleMemberShortfall {
  entityId: string
  entityName: string
  currentSpend: number
  minimumSpend: number
  shortfall: number
}

export interface BundleShortfallResult {
  bundleId: string
  bundleLabel: string
  complianceMode: "all_or_nothing" | "proportional" | "cross_vendor"
  memberCount: number
  members: BundleMemberShortfall[]
  shortfallCount: number
  largestShortfall: number
  hasShortfalls: boolean
}

export interface BundleShortfallInput {
  bundleId: string
  bundleLabel: string
  status: Pick<BundleComputeResult, "complianceMode" | "members">
}

export function deriveBundleShortfalls(
  input: BundleShortfallInput,
): BundleShortfallResult {
  const { bundleId, bundleLabel, status } = input

  const members: BundleMemberShortfall[] = status.members.map((m) => ({
    entityId: m.contractId ?? m.vendorId ?? m.memberId,
    entityName: m.label,
    currentSpend: m.currentSpend,
    minimumSpend: m.minimumSpend,
    shortfall: m.shortfall,
  }))

  const below = members.filter(
    (m) => m.minimumSpend > 0 && !meetsBundleMinimum(m.currentSpend, m.minimumSpend),
  )
  const largestShortfall = below.reduce(
    (max, m) => Math.max(max, m.shortfall),
    0,
  )

  return {
    bundleId,
    bundleLabel,
    complianceMode: status.complianceMode,
    memberCount: members.length,
    members,
    shortfallCount: below.length,
    largestShortfall,
    hasShortfalls: below.length > 0,
  }
}
