import { describe, expect, it, vi, beforeEach } from "vitest"

const { getPrincipal, stats, activity, pending } = vi.hoisted(() => ({
  getPrincipal: vi.fn(),
  stats: vi.fn(),
  activity: vi.fn(),
  pending: vi.fn(),
}))

vi.mock("next/server", async (orig) => ({
  ...(await orig<typeof import("next/server")>()),
  connection: vi.fn().mockResolvedValue(undefined),
}))
vi.mock("@/lib/auth/principal", () => ({ getPrincipal }))
vi.mock("@/lib/actions/admin/dashboard", () => ({
  getAdminDashboardStats: stats,
  getAdminRecentActivity: activity,
  getAdminPendingActions: pending,
}))

import { GET } from "@/app/api/admin/dashboard/route"

beforeEach(() => {
  vi.clearAllMocks()
  stats.mockResolvedValue({ totalUsers: 1 })
  activity.mockResolvedValue([])
  pending.mockResolvedValue({ newFacilitySetups: 0 })
})

describe("GET /api/admin/dashboard", () => {
  it("returns 401 JSON without a session instead of redirecting", async () => {
    getPrincipal.mockResolvedValue(null)
    const res = await GET()
    expect(res.status).toBe(401)
    expect(await res.json()).toEqual({ error: "Unauthorized" })
    expect(stats).not.toHaveBeenCalled()
  })

  it("returns 403 JSON for a non-admin", async () => {
    getPrincipal.mockResolvedValue({ role: "facility" })
    const res = await GET()
    expect(res.status).toBe(403)
    expect(stats).not.toHaveBeenCalled()
  })

  it("serves the dashboard to an admin", async () => {
    getPrincipal.mockResolvedValue({ role: "admin" })
    const res = await GET()
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({
      stats: { totalUsers: 1 },
      activity: [],
      pending: { newFacilitySetups: 0 },
    })
    expect(activity).toHaveBeenCalledWith(10)
  })

  it("hides internal errors behind a fixed 500 message", async () => {
    getPrincipal.mockResolvedValue({ role: "admin" })
    stats.mockRejectedValue(new Error("connection string leaked"))
    vi.spyOn(console, "error").mockImplementation(() => {})
    const res = await GET()
    expect(res.status).toBe(500)
    expect(await res.json()).toEqual({ error: "Admin dashboard failed to load" })
  })
})
