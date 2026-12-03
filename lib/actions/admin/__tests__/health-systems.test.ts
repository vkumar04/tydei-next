import { describe, it, expect, vi, beforeEach } from "vitest"
import { Prisma } from "@/lib/generated/prisma/client"

const {
  requireAdminMock,
  hsCreate,
  hsUpdate,
  hsFindUnique,
  hsFindMany,
  facilityFindUnique,
  facilityUpdate,
  contractCount,
  logAudit,
} = vi.hoisted(() => ({
  contractCount: vi.fn(),
  requireAdminMock: vi.fn(),
  hsCreate: vi.fn(),
  hsUpdate: vi.fn(),
  hsFindUnique: vi.fn(),
  hsFindMany: vi.fn(),
  facilityFindUnique: vi.fn(),
  facilityUpdate: vi.fn(),
  logAudit: vi.fn(),
}))

vi.mock("@/lib/actions/auth", () => ({ requireAdmin: requireAdminMock }))
vi.mock("@/lib/db", () => {
  const client = {
    healthSystem: { create: hsCreate, update: hsUpdate, findUnique: hsFindUnique, findMany: hsFindMany },
    facility: { findUnique: facilityFindUnique, update: facilityUpdate },
    contract: { count: contractCount },
    $transaction: (fn: (tx: unknown) => Promise<unknown>) => fn(client),
  }
  return { prisma: client }
})
vi.mock("@/lib/audit", () => ({ logAudit: (...a: unknown[]) => logAudit(...a) }))
vi.mock("@/lib/serialize", () => ({ serialize: <T,>(v: T) => v }))

import {
  adminAssignFacilityHealthSystem,
  adminCreateHealthSystem,
  adminGetHealthSystems,
  adminUpdateHealthSystem,
} from "@/lib/actions/admin/health-systems"

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, "error").mockImplementation(() => {})
  requireAdminMock.mockResolvedValue({ user: { id: "admin-1" } })
})

describe("admin health systems", () => {
  it("every action is gated by requireAdmin", async () => {
    requireAdminMock.mockRejectedValue(new Error("not admin"))
    await expect(adminGetHealthSystems()).rejects.toThrow()
    expect((await adminCreateHealthSystem({ name: "X" })).ok).toBe(false)
    expect((await adminUpdateHealthSystem("hs-1", { name: "X" })).ok).toBe(false)
    expect(
      (await adminAssignFacilityHealthSystem({ facilityId: "f1", healthSystemId: null })).ok,
    ).toBe(false)
    expect(hsCreate).not.toHaveBeenCalled()
    expect(hsUpdate).not.toHaveBeenCalled()
    expect(facilityUpdate).not.toHaveBeenCalled()
  })

  it("creates with normalized fields and audits", async () => {
    hsCreate.mockResolvedValue({ id: "hs-1", name: "Lighthouse Health" })
    const result = await adminCreateHealthSystem({
      name: " Lighthouse Health ",
      code: "lhh",
      primaryContactEmail: "",
    })
    expect(result).toEqual({ ok: true, data: { id: "hs-1", name: "Lighthouse Health" } })
    expect(hsCreate.mock.calls[0][0].data).toMatchObject({
      name: "Lighthouse Health",
      code: "LHH",
      primaryContactEmail: null,
    })
    expect(logAudit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "health_system.created", entityId: "hs-1" }),
    )
  })

  it("turns a duplicate code into a readable error", async () => {
    hsCreate.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError("Unique constraint failed", {
        code: "P2002",
        clientVersion: "test",
      }),
    )
    const result = await adminCreateHealthSystem({ name: "A", code: "DUP" })
    expect(result).toMatchObject({ ok: false, error: 'A health system with code "DUP" already exists.' })
  })

  it("update audits the changed fields only", async () => {
    hsFindUnique.mockResolvedValue({
      name: "Old",
      code: null,
      headquarters: null,
      primaryContactEmail: null,
      phone: null,
      website: null,
    })
    hsUpdate.mockResolvedValue({ id: "hs-1", name: "New" })
    await adminUpdateHealthSystem("hs-1", { name: "New" })
    expect(logAudit.mock.calls[0][0].metadata.changes).toEqual({
      name: { from: "Old", to: "New" },
    })
  })

  it("assigns a facility, refuses an unknown health system, and audits from/to", async () => {
    facilityFindUnique.mockResolvedValue({
      name: "Lighthouse Surgical Center",
      healthSystemId: null,
      healthSystem: null,
    })
    hsFindUnique.mockResolvedValueOnce(null)
    const missing = await adminAssignFacilityHealthSystem({
      facilityId: "f1",
      healthSystemId: "hs-missing",
    })
    expect(missing).toMatchObject({ ok: false, error: "Health system not found" })
    expect(facilityUpdate).not.toHaveBeenCalled()

    hsFindUnique.mockResolvedValueOnce({ id: "hs-1", name: "Lighthouse Health" })
    const ok = await adminAssignFacilityHealthSystem({ facilityId: "f1", healthSystemId: "hs-1" })
    expect(ok).toEqual({
      ok: true,
      data: { facilityId: "f1", healthSystemId: "hs-1", retainedContractLinks: 0 },
    })
    expect(contractCount).not.toHaveBeenCalled()
    expect(facilityUpdate).toHaveBeenCalledWith({
      where: { id: "f1" },
      data: { healthSystemId: "hs-1" },
    })
    expect(logAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "facility.health_system_changed",
        metadata: expect.objectContaining({
          from: { id: null, name: null },
          to: { id: "hs-1", name: "Lighthouse Health" },
        }),
      }),
    )
  })

  it("reports the contract links a facility keeps when it moves between health systems", async () => {
    facilityFindUnique.mockResolvedValue({
      name: "F",
      healthSystemId: "hs-old",
      healthSystem: { name: "Old" },
    })
    hsFindUnique.mockResolvedValue({ id: "hs-1", name: "New" })
    contractCount.mockResolvedValue(3)
    const moved = await adminAssignFacilityHealthSystem({ facilityId: "f1", healthSystemId: "hs-1" })
    expect(moved).toMatchObject({ ok: true, data: { retainedContractLinks: 3 } })
    expect(contractCount).toHaveBeenCalledWith({
      where: { OR: [{ facilityId: "f1" }, { contractFacilities: { some: { facilityId: "f1" } } }] },
    })
  })

  it("does not write or audit when the assignment is unchanged", async () => {
    facilityFindUnique.mockResolvedValue({
      name: "F",
      healthSystemId: "hs-1",
      healthSystem: { name: "H" },
    })
    hsFindUnique.mockResolvedValue({ id: "hs-1", name: "H" })
    await adminAssignFacilityHealthSystem({ facilityId: "f1", healthSystemId: "hs-1" })
    expect(facilityUpdate).not.toHaveBeenCalled()
    expect(logAudit).not.toHaveBeenCalled()
  })
})
