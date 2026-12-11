import type { POStatus } from "@/lib/generated/prisma/client"

export interface VendorPOHeroStats {
  totalPOs: number
  totalValue: number
  pendingApproval: number
  fulfilled: number
  completionRate: number
}

export function vendorPOHeroStats(input: {
  total: number
  totalValue: number
  statusCounts: Partial<Record<POStatus, number>> | undefined
}): VendorPOHeroStats {
  const counts = input.statusCounts ?? {}
  const totalPOs = Math.max(0, input.total - (counts.cancelled ?? 0))
  const fulfilled = counts.completed ?? 0
  return {
    totalPOs,
    totalValue: input.totalValue,
    pendingApproval: (counts.pending ?? 0) + (counts.draft ?? 0),
    fulfilled,
    completionRate: totalPOs > 0 ? Math.round((fulfilled / totalPOs) * 100) : 0,
  }
}
