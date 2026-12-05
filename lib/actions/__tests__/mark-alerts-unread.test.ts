import { describe, it, expect, vi, beforeEach } from "vitest"

type Row = {
  id: string
  facilityId: string
  vendorId: string | null
  portalType: "facility" | "vendor"
  status: "new_alert" | "read" | "resolved" | "dismissed"
  readAt: Date | null
}

const state = vi.hoisted(() => ({
  rows: [] as Row[],
  canMutate: true,
  updateManyCalls: [] as Array<{ where: Record<string, unknown>; data: Record<string, unknown> }>,
}))

const m = vi.hoisted(() => ({
  requireFacility: vi.fn(),
  requireVendorDivisionScope: vi.fn(),
  requireCanMutate: vi.fn(),
  logAudit: vi.fn(),
}))

function matchesFacilityWhere(r: Row, where: Record<string, unknown>): boolean {
  const ids = (where.id as { in: string[] }).in
  return (
    ids.includes(r.id) &&
    r.facilityId === where.facilityId &&
    r.portalType === where.portalType &&
    r.status === where.status
  )
}

function matchesVendorWhere(r: Row, where: Record<string, unknown>): boolean {
  const ids = (where.id as { in: string[] }).in
  const and = where.AND as Array<Record<string, unknown>>
  const statusClause = and.find((c) => "status" in c)
  const portalClause = and.find((c) => "portalType" in c)
  return (
    ids.includes(r.id) &&
    r.vendorId === where.vendorId &&
    r.portalType === portalClause?.portalType &&
    r.status === statusClause?.status
  )
}

vi.mock("@/lib/db", () => ({
  prisma: {
    alert: {
      updateMany: async (args: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
        state.updateManyCalls.push(args)
        const vendorSide = "vendorId" in args.where
        const hit = state.rows.filter((r) =>
          vendorSide ? matchesVendorWhere(r, args.where) : matchesFacilityWhere(r, args.where),
        )
        for (const r of hit) Object.assign(r, args.data)
        return { count: hit.length }
      },
    },
  },
}))
vi.mock("@/lib/actions/auth", () => ({
  requireFacility: (...a: unknown[]) => m.requireFacility(...a),
}))
vi.mock("@/lib/divisions/caller-divisions", () => ({
  requireVendorDivisionScope: (...a: unknown[]) => m.requireVendorDivisionScope(...a),
}))
vi.mock("@/lib/actions/auth-permissions", () => ({
  requireCanMutate: (...a: unknown[]) => m.requireCanMutate(...a),
}))
vi.mock("@/lib/audit", () => ({ logAudit: (...a: unknown[]) => m.logAudit(...a) }))
vi.mock("@/lib/actions/analytics/_cache", () => ({
  invalidateFacilityAnalytics: vi.fn(async () => undefined),
}))

import { AccessDeniedError } from "@/lib/auth/access-error"
import { markAlertsUnread } from "@/lib/actions/alerts"
import { markVendorAlertsUnread } from "@/lib/actions/vendor-alerts"

beforeEach(() => {
  for (const fn of Object.values(m)) fn.mockReset()
  state.canMutate = true
  state.updateManyCalls = []
  state.rows = [
    { id: "a-read", facilityId: "fac-1", vendorId: null, portalType: "facility", status: "read", readAt: new Date() },
    { id: "a-new", facilityId: "fac-1", vendorId: null, portalType: "facility", status: "new_alert", readAt: null },
    { id: "a-resolved", facilityId: "fac-1", vendorId: null, portalType: "facility", status: "resolved", readAt: new Date() },
    { id: "a-dismissed", facilityId: "fac-1", vendorId: null, portalType: "facility", status: "dismissed", readAt: new Date() },
    { id: "a-other-fac", facilityId: "fac-2", vendorId: null, portalType: "facility", status: "read", readAt: new Date() },
    { id: "a-vendor-portal", facilityId: "fac-1", vendorId: "ven-1", portalType: "vendor", status: "read", readAt: new Date() },
    { id: "v-read", facilityId: "fac-1", vendorId: "ven-1", portalType: "vendor", status: "read", readAt: new Date() },
    { id: "v-resolved", facilityId: "fac-1", vendorId: "ven-1", portalType: "vendor", status: "resolved", readAt: new Date() },
    { id: "v-other-vendor", facilityId: "fac-1", vendorId: "ven-2", portalType: "vendor", status: "read", readAt: new Date() },
  ]
  m.requireFacility.mockResolvedValue({ facility: { id: "fac-1" }, user: { id: "u-1" } })
  m.requireVendorDivisionScope.mockResolvedValue({ vendor: { id: "ven-1" }, user: { id: "vu-1" }, divisionIds: undefined })
  m.requireCanMutate.mockImplementation(async () => {
    if (!state.canMutate) throw new AccessDeniedError("Your access is read-only")
    return { tier: "advanced", side: "facility" }
  })
})

const row = (id: string) => state.rows.find((r) => r.id === id)!

describe("markAlertsUnread (facility)", () => {
  it("moves only read alerts back to new_alert and clears readAt", async () => {
    const result = await markAlertsUnread(["a-read", "a-new", "a-resolved", "a-dismissed"])
    expect(result).toEqual({ updated: 1 })
    expect(row("a-read")).toMatchObject({ status: "new_alert", readAt: null })
    expect(row("a-resolved").status).toBe("resolved")
    expect(row("a-dismissed").status).toBe("dismissed")
    expect(row("a-new").status).toBe("new_alert")
  })

  it("is scoped to the caller's facility and the facility portal", async () => {
    await markAlertsUnread(["a-other-fac", "a-vendor-portal"])
    expect(row("a-other-fac").status).toBe("read")
    expect(row("a-vendor-portal").status).toBe("read")
    expect(state.updateManyCalls[0]!.where).toMatchObject({
      facilityId: "fac-1",
      portalType: "facility",
      status: "read",
    })
  })

  it("blocks the read-only tier before writing", async () => {
    state.canMutate = false
    await expect(markAlertsUnread(["a-read"])).rejects.toThrow(/read-only/)
    expect(state.updateManyCalls).toHaveLength(0)
    expect(row("a-read").status).toBe("read")
  })

  it("audits the change", async () => {
    await markAlertsUnread(["a-read"])
    expect(m.logAudit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "alerts.mark_unread", userId: "u-1" }),
    )
  })
})

describe("markVendorAlertsUnread", () => {
  it("moves only the vendor's read alerts back to new_alert", async () => {
    const result = await markVendorAlertsUnread(["v-read", "v-resolved", "v-other-vendor"])
    expect(result).toEqual({ updated: 1 })
    expect(row("v-read")).toMatchObject({ status: "new_alert", readAt: null })
    expect(row("v-resolved").status).toBe("resolved")
    expect(row("v-other-vendor").status).toBe("read")
    expect(m.logAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: "vu-1",
        action: "alerts.vendor_mark_unread",
        metadata: expect.objectContaining({ vendorId: "ven-1", updated: 1 }),
      }),
    )
  })

  it("filters through vendorAlertScope, including the division clause", async () => {
    m.requireVendorDivisionScope.mockResolvedValue({ vendor: { id: "ven-1" }, user: { id: "vu-1" }, divisionIds: ["div-a"] })
    await markVendorAlertsUnread(["v-read"])
    const where = state.updateManyCalls[0]!.where
    const and = where.AND as Array<Record<string, unknown>>
    expect(and).toContainEqual({ vendorId: "ven-1" })
    expect(and).toContainEqual({ portalType: "vendor" })
    expect(and).toContainEqual({ status: "read" })
    expect(JSON.stringify(and)).toContain("div-a")
  })

  it("returns a failure instead of throwing for the read-only tier", async () => {
    state.canMutate = false
    const result = await markVendorAlertsUnread(["v-read"])
    expect(result).toMatchObject({ ok: false, error: "Your access is read-only" })
    expect(state.updateManyCalls).toHaveLength(0)
  })

  it("never echoes raw error text", async () => {
    m.requireVendorDivisionScope.mockRejectedValue(new Error("db password=hunter2"))
    const result = await markVendorAlertsUnread(["v-read"])
    expect(result).toEqual({ ok: false, error: "Could not mark the alerts unread." })
  })
})
