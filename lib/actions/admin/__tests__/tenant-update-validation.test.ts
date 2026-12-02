import { describe, expect, it, vi, beforeEach } from "vitest"

const { facilityFindUnique, facilityUpdate, vendorFindUnique, vendorUpdate, logAudit } =
  vi.hoisted(() => ({
    facilityFindUnique: vi.fn(),
    facilityUpdate: vi.fn(),
    vendorFindUnique: vi.fn(),
    vendorUpdate: vi.fn(),
    logAudit: vi.fn(),
  }))

vi.mock("@/lib/actions/auth", () => ({
  requireAdmin: vi.fn().mockResolvedValue({ user: { id: "admin-1" } }),
}))
vi.mock("@/lib/db", () => ({
  prisma: {
    facility: { findUnique: facilityFindUnique, update: facilityUpdate },
    vendor: { findUnique: vendorFindUnique, update: vendorUpdate },
  },
}))
vi.mock("@/lib/audit", () => ({ logAudit: (...a: unknown[]) => logAudit(...a) }))
vi.mock("@/lib/serialize", () => ({ serialize: <T,>(v: T) => v }))

import { adminUpdateFacility } from "@/lib/actions/admin/facilities"
import { adminUpdateVendor } from "@/lib/actions/admin/vendors"

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, "error").mockImplementation(() => {})
  facilityFindUnique.mockResolvedValue({
    name: "Old Name",
    type: "hospital",
    address: null,
    city: "Boston",
    state: "MA",
    zip: null,
    beds: null,
    healthSystemId: null,
    status: "active",
  })
  facilityUpdate.mockImplementation(({ where, data }) =>
    Promise.resolve({ id: where.id, name: data.name ?? "Old Name" }),
  )
  vendorFindUnique.mockResolvedValue({
    name: "Acme",
    code: null,
    displayName: null,
    division: null,
    contactName: null,
    contactEmail: null,
    contactPhone: null,
    website: null,
    address: null,
    status: "active",
    tier: "standard",
  })
  vendorUpdate.mockImplementation(({ where, data }) =>
    Promise.resolve({ id: where.id, name: data.name ?? "Acme" }),
  )
})

describe("adminUpdateFacility", () => {
  it("never passes a client-supplied organizationId or unknown field to Prisma", async () => {
    const result = await adminUpdateFacility("f-1", {
      name: "New Name",
      organizationId: "someone-elses-org",
      id: "f-2",
    } as never)
    expect(result.ok).toBe(true)
    const data = facilityUpdate.mock.calls[0][0].data
    expect(data).toEqual({ name: "New Name" })
    expect(data).not.toHaveProperty("organizationId")
    expect(facilityUpdate.mock.calls[0][0].where).toEqual({ id: "f-1" })
  })

  it("rejects an invalid status instead of writing it", async () => {
    const result = await adminUpdateFacility("f-1", { status: "deleted" } as never)
    expect(result.ok).toBe(false)
    expect(result.ok ? "" : result.error).toMatch(/^status:/)
    expect(facilityUpdate).not.toHaveBeenCalled()
  })

  it("audits what changed", async () => {
    await adminUpdateFacility("f-1", { name: "New Name", status: "inactive", city: "Boston" })
    expect(logAudit).toHaveBeenCalledWith({
      userId: "admin-1",
      action: "facility.updated",
      entityType: "facility",
      entityId: "f-1",
      metadata: {
        name: "New Name",
        changes: {
          name: { from: "Old Name", to: "New Name" },
          status: { from: "active", to: "inactive" },
        },
      },
    })
  })

  it("returns a readable error for a missing facility", async () => {
    facilityFindUnique.mockResolvedValue(null)
    const result = await adminUpdateFacility("nope", { name: "X" })
    expect(result).toEqual({ ok: false, error: "Facility not found", code: undefined })
  })
})

describe("adminUpdateVendor", () => {
  it("whitelists fields and lets the operator set the tier", async () => {
    const result = await adminUpdateVendor("v-1", {
      tier: "premium",
      organizationId: "other-org",
    } as never)
    expect(result.ok).toBe(true)
    expect(vendorUpdate.mock.calls[0][0].data).toEqual({ tier: "premium" })
    expect(logAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "vendor.updated",
        metadata: { name: "Acme", changes: { tier: { from: "standard", to: "premium" } } },
      }),
    )
  })

  it("rejects a tier outside the enum", async () => {
    const result = await adminUpdateVendor("v-1", { tier: "platinum" } as never)
    expect(result.ok).toBe(false)
    expect(vendorUpdate).not.toHaveBeenCalled()
  })

  it("explains a duplicate vendor name instead of surfacing a raw Prisma code", async () => {
    const clash = Object.assign(new Error("Unique constraint failed"), {
      name: "PrismaClientKnownRequestError",
      code: "P2002",
    })
    vendorUpdate.mockRejectedValue(clash)
    const result = await adminUpdateVendor("v-1", { name: "Stryker" })
    expect(result.ok).toBe(false)
    expect(result.ok ? "" : result.error).toBe('A vendor named "Stryker" already exists.')
  })
})
