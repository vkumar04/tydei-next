import { describe, it, expect, vi, beforeEach } from "vitest"

const h = vi.hoisted(() => ({
  facilityFindMany: vi.fn(),
  assignmentFindMany: vi.fn(),
  requireFacility: vi.fn(),
  accessContext: vi.fn(),
}))

vi.mock("@/lib/db", () => ({
  prisma: {
    facility: { findMany: h.facilityFindMany },
    facilityAssignment: { findMany: h.assignmentFindMany },
  },
}))
vi.mock("@/lib/actions/auth", () => ({ requireFacility: h.requireFacility }))
vi.mock("@/lib/actions/auth-permissions", () => ({
  getCurrentAccessContext: h.accessContext,
  requireCan: vi.fn(async () => undefined),
}))

import { assertFacilitiesLinkableByCaller } from "@/lib/contracts/health-system-facilities"

const home = { id: "f-home", healthSystemId: "hs-1" }

beforeEach(() => {
  vi.clearAllMocks()
  h.requireFacility.mockResolvedValue({ facility: home, user: { id: "u-1" } })
  h.facilityFindMany.mockResolvedValue([
    { id: "f-home" },
    { id: "f-assigned" },
    { id: "f-unassigned" },
  ])
  h.assignmentFindMany.mockResolvedValue([{ facilityId: "f-assigned" }])
})

describe("linking facilities to a contract is limited to the caller's assigned facilities", () => {
  it("rejects a facility in the health system the facility user is not assigned to", async () => {
    h.accessContext.mockResolvedValue({ tier: "advanced", side: "facility" })
    await expect(
      assertFacilitiesLinkableByCaller(home, ["f-assigned", "f-unassigned"]),
    ).rejects.toThrow(/assigned to/)
  })

  it("allows the facility user's home and assigned facilities", async () => {
    h.accessContext.mockResolvedValue({ tier: "advanced", side: "facility" })
    await expect(
      assertFacilitiesLinkableByCaller(home, ["f-home", "f-assigned"]),
    ).resolves.toBeUndefined()
    expect(h.assignmentFindMany).toHaveBeenCalledWith({
      where: { userId: "u-1", facilityId: { in: ["f-home", "f-assigned", "f-unassigned"] } },
      select: { facilityId: true },
    })
  })

  it("keeps the super-user behaviour of linking any facility in the health system", async () => {
    h.accessContext.mockResolvedValue({ tier: "super", side: "facility" })
    await expect(
      assertFacilitiesLinkableByCaller(home, ["f-assigned", "f-unassigned"]),
    ).resolves.toBeUndefined()
    expect(h.assignmentFindMany).not.toHaveBeenCalled()
  })

  it("still rejects a super user's facility outside the health system", async () => {
    h.accessContext.mockResolvedValue({ tier: "super", side: "facility" })
    await expect(
      assertFacilitiesLinkableByCaller(home, ["f-other-tenant"]),
    ).rejects.toThrow(/health system/)
  })

  it("leaves facilities already linked to the contract alone", async () => {
    h.accessContext.mockResolvedValue({ tier: "advanced", side: "facility" })
    await expect(
      assertFacilitiesLinkableByCaller(home, ["f-home", "f-unassigned"], ["f-home", "f-unassigned"]),
    ).resolves.toBeUndefined()
    expect(h.accessContext).not.toHaveBeenCalled()
  })
})
