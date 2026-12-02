import { describe, expect, it, vi, beforeEach } from "vitest"

const vendorFindMany = vi.fn()
const facilityFindMany = vi.fn()

vi.mock("@/lib/db", () => ({
  prisma: {
    vendor: { findMany: (a: unknown) => vendorFindMany(a) },
    facility: { findMany: (a: unknown) => facilityFindMany(a) },
  },
}))
vi.mock("@/lib/actions/auth", () => ({ requireAdmin: vi.fn().mockResolvedValue({}) }))
vi.mock("@/lib/audit", () => ({ logAudit: vi.fn() }))
vi.mock("@/lib/serialize", () => ({ serialize: <T,>(v: T) => v }))

function prodShapedVendors() {
  return Array.from({ length: 201 }, (_, i) => ({
    id: `v-${i}`,
    name: `Vendor ${String(i).padStart(3, "0")}`,
    organizationId: i === 18 || i === 168 ? `org-${i}` : null,
  }))
}

beforeEach(() => {
  vi.clearAllMocks()
  vendorFindMany.mockResolvedValue(prodShapedVendors())
  facilityFindMany.mockResolvedValue([
    { id: "f-1", name: "Lighthouse Surgical Center", organizationId: "org-a" },
  ])
})

describe("adminGetVendorOptions", () => {
  it("never paginates — no take or skip reaches Prisma", async () => {
    const { adminGetVendorOptions } = await import("@/lib/actions/admin/vendors")
    await adminGetVendorOptions()
    const arg = vendorFindMany.mock.calls[0]?.[0] ?? {}
    expect(arg).not.toHaveProperty("take")
    expect(arg).not.toHaveProperty("skip")
  })

  it("returns the full catalog, not one page of it", async () => {
    const { adminGetVendorOptions } = await import("@/lib/actions/admin/vendors")
    const opts = await adminGetVendorOptions()
    expect(opts).toHaveLength(201)
    expect(opts.length).toBeGreaterThan(20)
  })

  it("includes an assignable vendor that sorts far past the old page boundary", async () => {
    const { adminGetVendorOptions } = await import("@/lib/actions/admin/vendors")
    const opts = await adminGetVendorOptions()
    const assignable = opts.filter((o) => o.canHaveUsers)
    expect(assignable).toHaveLength(2)
    expect(opts.findIndex((o) => o.id === "v-168")).toBeGreaterThan(20)
    expect(assignable.map((o) => o.id)).toContain("v-168")
  })

  it("marks a tenant with no Organization as unable to hold users", async () => {
    const { adminGetVendorOptions } = await import("@/lib/actions/admin/vendors")
    const opts = await adminGetVendorOptions()
    expect(opts.find((o) => o.id === "v-0")?.canHaveUsers).toBe(false)
    expect(opts.find((o) => o.id === "v-168")?.canHaveUsers).toBe(true)
  })
})

describe("adminGetFacilityOptions", () => {
  it("never paginates either", async () => {
    const { adminGetFacilityOptions } = await import(
      "@/lib/actions/admin/facilities"
    )
    await adminGetFacilityOptions()
    const arg = facilityFindMany.mock.calls[0]?.[0] ?? {}
    expect(arg).not.toHaveProperty("take")
    expect(arg).not.toHaveProperty("skip")
  })
})
