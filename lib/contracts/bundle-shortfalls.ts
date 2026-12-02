import type { BundleComputeResult } from "@/lib/contracts/bundle-compute"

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
  members: Array<{
    contractId: string | null
    vendorId: string | null
    minimumSpend: number | null
    contractName?: string | null
    vendorName?: string | null
  }>
  status: BundleComputeResult
}

export function deriveBundleShortfalls(
  input: BundleShortfallInput,
): BundleShortfallResult {
  const { bundleId, bundleLabel, members: dbMembers, status } = input
  const complianceMode = status.complianceMode
  const memberCount = dbMembers.length

  const members: BundleMemberShortfall[] = []

  if (status.allOrNothing) {
    const shortfallByIndex = new Map<number, number>()
    for (const s of status.allOrNothing.shortfalls) {
      shortfallByIndex.set(s.index, s.shortfall)
    }
    dbMembers.forEach((m, i) => {
      const min = m.minimumSpend ?? 0
      const shortfall = shortfallByIndex.get(i) ?? 0
      const currentSpend = Math.max(0, min - shortfall)
      members.push({
        entityId: m.contractId ?? m.vendorId ?? "",
        entityName:
          m.contractName ?? m.vendorName ?? "Unknown",
        currentSpend,
        minimumSpend: min,
        shortfall,
      })
    })
  } else if (status.crossVendor) {
    for (const v of status.crossVendor.perVendor) {
      members.push({
        entityId: v.vendorId,
        entityName: v.vendorName,
        currentSpend: v.spend,
        minimumSpend: v.spend + (v.shortfall ?? 0),
        shortfall: v.shortfall ?? 0,
      })
    }
  } else if (status.proportional) {
    if (status.proportional.lostRebate > 0) {
      members.push({
        entityId: bundleId,
        entityName: "Weighted compliance",
        currentSpend: status.proportional.totalSpend,
        minimumSpend:
          status.proportional.totalSpend + status.proportional.lostRebate,
        shortfall: status.proportional.lostRebate,
      })
    }
  }

  const below = members.filter((m) => m.shortfall > 0)
  const largestShortfall = below.reduce(
    (max, m) => Math.max(max, m.shortfall),
    0,
  )

  return {
    bundleId,
    bundleLabel,
    complianceMode,
    memberCount,
    members,
    shortfallCount: below.length,
    largestShortfall,
    hasShortfalls: below.length > 0,
  }
}
