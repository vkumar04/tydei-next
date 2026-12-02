"use server"

import { prisma } from "@/lib/db"
import { requireAdmin } from "@/lib/actions/auth"
import { serialize } from "@/lib/serialize"
import { getStripe } from "@/lib/stripe"
import { loadRecurringRevenue } from "@/lib/billing/recurring-revenue"
import { inForceContractWhere } from "@/lib/contracts/lifecycle-status"

async function recurringRevenueOrNull() {
  try {
    return await loadRecurringRevenue(getStripe())
  } catch (err) {
    console.error("[getAdminDashboardStats] recurring revenue unavailable", err)
    return null
  }
}

export async function getAdminDashboardStats() {
  await requireAdmin()

  const now = new Date()
  const thirtyDaysAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000)

  const [
    totalFacilities,
    totalVendors,
    totalUsers,
    totalContracts,
    recurringRevenue,
    activeFacilities,
    activeVendors,
    activeUsers,
    activeContracts,
  ] = await Promise.all([
    prisma.facility.count(),
    prisma.vendor.count(),
    prisma.user.count({ where: { deactivatedAt: null } }),
    prisma.contract.count(),
    recurringRevenueOrNull(),
    prisma.facility.count({ where: { status: "active" } }),
    prisma.vendor.count({ where: { status: "active" } }),
    prisma.user.count({
      where: { deactivatedAt: null, lastLoginAt: { gte: thirtyDaysAgo } },
    }),
    prisma.contract.count({ where: inForceContractWhere(now) }),
  ])

  return serialize({
    totalFacilities,
    totalVendors,
    totalUsers,
    totalContracts,
    mrr: recurringRevenue?.mrr ?? null,
    activeSubscriptions: recurringRevenue?.billableSubscriptions ?? null,
    activeFacilities,
    activeVendors,
    activeUsers,
    activeContracts,
  })
}

export interface ActivityEntry {
  id: string
  type: "user_created" | "facility_created" | "contract_created" | "alert"
  description: string
  timestamp: string
}

const MAX_ACTIVITY_LIMIT = 50

export async function getAdminRecentActivity(requested = 10): Promise<ActivityEntry[]> {
  await requireAdmin()
  const limit = Math.min(
    Math.max(Number.isFinite(requested) ? Math.trunc(requested) : 10, 1),
    MAX_ACTIVITY_LIMIT,
  )

  const [recentUsers, recentContracts] = await Promise.all([
    prisma.user.findMany({
      orderBy: { createdAt: "desc" },
      take: Math.ceil(limit / 2),
      select: { id: true, name: true, role: true, createdAt: true },
    }),
    prisma.contract.findMany({
      orderBy: { createdAt: "desc" },
      take: Math.ceil(limit / 2),
      include: { vendor: { select: { name: true } } },
    }),
  ])

  const entries: ActivityEntry[] = [
    ...recentUsers.map((u) => ({
      id: u.id,
      type: "user_created" as const,
      description: `New ${u.role} user registered: ${u.name}`,
      timestamp: u.createdAt.toISOString(),
    })),
    ...recentContracts.map((c) => ({
      id: c.id,
      type: "contract_created" as const,
      description: `Contract created: ${c.name} with ${c.vendor.name}`,
      timestamp: c.createdAt.toISOString(),
    })),
  ]

  return serialize(entries
    .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())
    .slice(0, limit))
}

export async function getAdminPendingActions() {
  await requireAdmin()

  const now = new Date()
  const thirtyDaysOut = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000)

  const [newFacilitySetups, trialExpirations, contractPaymentsDue] = await Promise.all([
    prisma.facility.count({ where: { status: "pending" } }),
    prisma.contract.count({
      where: {
        AND: [inForceContractWhere(now), { expirationDate: { lte: thirtyDaysOut } }],
      },
    }),
    prisma.alert.count({
      where: { alertType: "payment_due", status: "new_alert" },
    }),
  ])

  return serialize({ newFacilitySetups, trialExpirations, contractPaymentsDue })
}
