import { describe, expect, it, vi, beforeEach } from "vitest"
import { readFileSync } from "node:fs"
import path from "node:path"

const { userCount, userFindMany, contractFindMany, contractCount, facilityCount, vendorCount, alertCount, loadRecurringRevenue, facilityFindMany, vendorFindMany } =
  vi.hoisted(() => ({
    facilityFindMany: vi.fn(),
    vendorFindMany: vi.fn(),
    userCount: vi.fn(),
    userFindMany: vi.fn(),
    contractFindMany: vi.fn(),
    contractCount: vi.fn(),
    facilityCount: vi.fn(),
    vendorCount: vi.fn(),
    alertCount: vi.fn(),
    loadRecurringRevenue: vi.fn(),
  }))

vi.mock("@/lib/db", () => ({
  prisma: {
    user: { count: userCount, findMany: userFindMany },
    contract: { count: contractCount, findMany: contractFindMany },
    facility: { count: facilityCount, findMany: facilityFindMany },
    vendor: { count: vendorCount, findMany: vendorFindMany },
    alert: { count: alertCount },
  },
}))
vi.mock("@/lib/actions/auth", () => ({ requireAdmin: vi.fn().mockResolvedValue({}) }))
vi.mock("@/lib/serialize", () => ({ serialize: <T,>(v: T) => v }))
vi.mock("@/lib/stripe", () => ({ getStripe: () => ({}) }))
vi.mock("@/lib/billing/recurring-revenue", () => ({ loadRecurringRevenue }))

import {
  getAdminDashboardStats,
  getAdminPendingActions,
  getAdminRecentActivity,
} from "@/lib/actions/admin/dashboard"

beforeEach(() => {
  vi.clearAllMocks()
  userCount.mockResolvedValue(0)
  contractCount.mockResolvedValue(0)
  facilityCount.mockResolvedValue(0)
  vendorCount.mockResolvedValue(0)
  alertCount.mockResolvedValue(3)
  userFindMany.mockResolvedValue([])
  contractFindMany.mockResolvedValue([])
  facilityFindMany.mockResolvedValue([])
  vendorFindMany.mockResolvedValue([])
  loadRecurringRevenue.mockResolvedValue({ mrr: 1200, billableSubscriptions: 4 })
})

describe("getAdminDashboardStats", () => {
  it("excludes deactivated users from both user numbers", async () => {
    await getAdminDashboardStats()
    expect(userCount).toHaveBeenCalledTimes(2)
    for (const [args] of userCount.mock.calls) {
      expect(args.where.deactivatedAt).toBeNull()
    }
    const recent = userCount.mock.calls.find(([a]) => a.where.lastLoginAt)
    expect(recent?.[0].where.lastLoginAt.gte).toBeInstanceOf(Date)
  })

  it("reports billable subscriptions from the canonical recurring-revenue summary", async () => {
    const stats = await getAdminDashboardStats()
    expect(stats.mrr).toBe(1200)
    expect(stats.activeSubscriptions).toBe(4)
  })
})

describe("getAdminRecentActivity", () => {
  it("clamps the limit so a client cannot pull the whole user table", async () => {
    await getAdminRecentActivity(1_000_000)
    for (const findMany of [userFindMany, contractFindMany, facilityFindMany, vendorFindMany]) {
      expect(findMany.mock.calls[0][0].take).toBe(50)
    }
  })

  it("floors nonsense limits to one", async () => {
    await getAdminRecentActivity(-5)
    expect(userFindMany.mock.calls[0][0].take).toBe(1)
    await getAdminRecentActivity(Number.NaN)
    expect(userFindMany.mock.calls[1][0].take).toBe(10)
  })
})

describe("getAdminPendingActions", () => {
  it("names contract payment-due alerts for what they are", async () => {
    const pending = await getAdminPendingActions()
    expect(pending).toHaveProperty("contractPaymentsDue", 3)
    expect(pending).not.toHaveProperty("failedPayments")
  })
})

describe("admin dashboard client", () => {
  const src = readFileSync(
    path.resolve(process.cwd(), "components/admin/admin-dashboard-client.tsx"),
    "utf8",
  )

  it("has no hard-coded response-time tile", () => {
    expect(src).not.toContain("2.4 days")
    expect(src).not.toContain("Avg. Response Time")
  })

  it("does not call contract payment alerts failed Stripe payments", () => {
    expect(src).not.toMatch(/Payment failed/i)
  })

  it("labels the 30-day login count as a rolling window", () => {
    expect(src).not.toContain("active this month")
    expect(src).toContain("signed in in the last 30 days")
  })
})
