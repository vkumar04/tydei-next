import { beforeEach, describe, expect, it, vi } from "vitest"

const { userFindMany, contractFindMany, facilityFindMany, vendorFindMany } =
  vi.hoisted(() => ({
    userFindMany: vi.fn(),
    contractFindMany: vi.fn(),
    facilityFindMany: vi.fn(),
    vendorFindMany: vi.fn(),
  }))

vi.mock("@/lib/db", () => ({
  prisma: {
    user: { findMany: userFindMany },
    contract: { findMany: contractFindMany },
    facility: { findMany: facilityFindMany },
    vendor: { findMany: vendorFindMany },
  },
}))
vi.mock("@/lib/actions/auth", () => ({ requireAdmin: vi.fn().mockResolvedValue({}) }))

import { getAdminRecentActivity } from "@/lib/actions/admin/dashboard"

beforeEach(() => {
  vi.clearAllMocks()
  userFindMany.mockResolvedValue([])
  contractFindMany.mockResolvedValue([])
  facilityFindMany.mockResolvedValue([])
  vendorFindMany.mockResolvedValue([])
})

describe("getAdminRecentActivity", () => {
  it("never selects or renders a user's email", async () => {
    userFindMany.mockResolvedValue([
      {
        id: "u1",
        name: "Pat Lee",
        role: "facility",
        createdAt: new Date("2026-11-30T00:00:00Z"),
        lastLoginAt: new Date("2026-11-30T01:00:00Z"),
      },
    ])
    const entries = await getAdminRecentActivity()
    const select = userFindMany.mock.calls[0][0].select
    expect(select).toBeDefined()
    expect(select.email).toBeUndefined()
    expect(entries[0].description).toBe("New facility user joined: Pat Lee")
  })

  it("does not call an invitee who never signed in registered", async () => {
    userFindMany.mockResolvedValue([
      {
        id: "u2",
        name: "Sam Invite",
        role: "vendor",
        createdAt: new Date("2026-11-30T00:00:00Z"),
        lastLoginAt: null,
      },
    ])
    const [entry] = await getAdminRecentActivity()
    expect(entry.description).toBe(
      "New vendor user added: Sam Invite (not signed in yet)",
    )
    expect(entry.description).not.toMatch(/registered/)
  })

  it("labels a contract as a contract and names its facility and origin", async () => {
    contractFindMany.mockResolvedValue([
      {
        id: "c1",
        name: "Spine Pricing",
        createdAt: new Date("2026-11-29T00:00:00Z"),
        vendor: { name: "Stryker" },
        facility: { name: "Lighthouse Surgical Center" },
        createdBy: { role: "facility" },
        approvedFromPending: [],
      },
    ])
    const [entry] = await getAdminRecentActivity()
    expect(entry.type).toBe("contract_created")
    expect(entry.description).toBe(
      "Contract created: Spine Pricing, Lighthouse Surgical Center with Stryker (added by facility)",
    )
  })

  it("names an approved vendor submission as such, never as added by the facility", async () => {
    contractFindMany.mockResolvedValue([
      {
        id: "c2",
        name: "Arthrex Pricing",
        createdAt: new Date("2026-11-29T00:00:00Z"),
        vendor: { name: "Arthrex" },
        facility: { name: "Lighthouse Surgical Center" },
        createdBy: null,
        approvedFromPending: [{ id: "p1" }],
      },
    ])
    const [entry] = await getAdminRecentActivity()
    expect(entry.description).toBe(
      "Contract created: Arthrex Pricing, Lighthouse Surgical Center with Arthrex (approved vendor submission)",
    )
    expect(contractFindMany.mock.calls[0][0].select.approvedFromPending).toBeDefined()
  })

  it("includes facility and vendor creation, newest first", async () => {
    facilityFindMany.mockResolvedValue([
      { id: "f1", name: "New Clinic", createdAt: new Date("2026-11-28T00:00:00Z") },
    ])
    vendorFindMany.mockResolvedValue([
      { id: "v1", name: "Acme Ortho", createdAt: new Date("2026-11-29T00:00:00Z") },
    ])
    const entries = await getAdminRecentActivity()
    expect(entries.map((e) => [e.type, e.description])).toEqual([
      ["vendor_created", "Vendor added: Acme Ortho"],
      ["facility_created", "Facility added: New Clinic"],
    ])
    expect(new Set(entries.map((e) => e.id)).size).toBe(entries.length)
  })
})
