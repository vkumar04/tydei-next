import { describe, it, expect, vi, beforeEach } from "vitest"
import { matchesWhere } from "@/tests/helpers/match-where"

const m = vi.hoisted(() => ({
  contracts: [] as Record<string, unknown>[],
  divisions: [] as Record<string, unknown>[],
  update: vi.fn(),
  requireCan: vi.fn(),
  requireCanMutate: vi.fn(),
  logAudit: vi.fn(),
  txDeleteMany: vi.fn(),
  txUpsert: vi.fn(),
  txUpdate: vi.fn(),
  scopeDivisionIds: undefined as string[] | undefined,
  vendorDivisions: [] as {
    id: string
    vendorId: string
    code: string
    name: string
    contracts: number
    pendingContracts: number
  }[],
}))

vi.mock("@/lib/db", () => ({
  prisma: {
    contract: {
      findFirst: vi.fn(async ({ where }: { where: Record<string, unknown> }) =>
        m.contracts.find((c) => matchesWhere(c, where)) ?? null,
      ),
      update: m.update,
    },
    $transaction: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) =>
      fn({
        vendorDivision: {
          findMany: vi.fn(async ({ where }: { where: Record<string, unknown> }) =>
            m.vendorDivisions
              .filter((d) => matchesWhere(d, where))
              .map((d) => ({
                id: d.id,
                code: d.code,
                name: d.name,
                _count: { contracts: d.contracts, pendingContracts: d.pendingContracts },
              })),
          ),
          deleteMany: m.txDeleteMany,
          upsert: m.txUpsert,
          update: m.txUpdate,
        },
      }),
    ),
    vendorDivision: {
      findFirst: vi.fn(async ({ where }: { where: Record<string, unknown> }) =>
        m.divisions.find((d) => matchesWhere(d, where)) ?? null,
      ),
    },
  },
}))
vi.mock("@/lib/divisions/caller-divisions", () => ({
  requireVendorDivisionScope: vi.fn(async () => ({
    vendor: { id: "v1" },
    user: { id: "u-admin" },
    divisionIds: m.scopeDivisionIds,
  })),
}))
vi.mock("@/lib/actions/auth", () => ({
  requireVendor: vi.fn(async () => ({ vendor: { id: "v1" }, user: { id: "u-admin" } })),
}))
vi.mock("@/lib/actions/auth-permissions", () => ({
  requireCan: m.requireCan,
  requireCanMutate: m.requireCanMutate,
}))
vi.mock("@/lib/actions/analytics/_cache", () => ({ invalidateVendorAnalytics: vi.fn() }))
vi.mock("@/lib/audit", () => ({ logAudit: m.logAudit }))
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }))

import { setContractVendorDivision, setVendorDivisions } from "@/lib/actions/vendor-divisions"

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, "error").mockImplementation(() => {})
  m.requireCan.mockResolvedValue({ tier: "super", side: "vendor" })
  m.requireCanMutate.mockResolvedValue({ tier: "super", side: "vendor" })
  m.contracts = [
    { id: "c-own", vendorId: "v1", additionalVendorIds: [], vendorDivisionId: null },
    { id: "c-grouped", vendorId: "v2", additionalVendorIds: ["v1"], vendorDivisionId: null },
    { id: "c-foreign", vendorId: "v3", additionalVendorIds: [], vendorDivisionId: null },
  ]
  m.divisions = [
    { id: "d-recon", vendorId: "v1" },
    { id: "d-spine", vendorId: "v1" },
    { id: "d-other", vendorId: "v3" },
  ]
  m.scopeDivisionIds = undefined
  m.vendorDivisions = [
    { id: "d-recon", vendorId: "v1", code: "RECON", name: "Recon", contracts: 0, pendingContracts: 0 },
    { id: "d-ins", vendorId: "v1", code: "INS", name: "Instruments", contracts: 0, pendingContracts: 0 },
  ]
})

describe("setContractVendorDivision", () => {
  it("assigns one of the vendor's divisions to its own contract and audits it", async () => {
    const res = await setContractVendorDivision({ contractId: "c-own", vendorDivisionId: "d-recon" })
    expect(res).toEqual({ contractId: "c-own", vendorDivisionId: "d-recon" })
    expect(m.update).toHaveBeenCalledWith({
      where: { id: "c-own", vendorId: "v1" },
      data: { vendorDivisionId: "d-recon" },
    })
    expect(m.logAudit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "contract.division_set", entityId: "c-own" }),
    )
  })

  it("lets an unrestricted user clear the division back to all-divisions visibility", async () => {
    await setContractVendorDivision({ contractId: "c-own", vendorDivisionId: null })
    expect(m.update).toHaveBeenCalledWith({
      where: { id: "c-own", vendorId: "v1" },
      data: { vendorDivisionId: null },
    })
  })

  it("refuses a division-restricted user clearing the division to all divisions", async () => {
    m.scopeDivisionIds = ["d-recon"]
    m.contracts[0].vendorDivisionId = "d-recon"
    await expect(
      setContractVendorDivision({ contractId: "c-own", vendorDivisionId: null }),
    ).rejects.toThrow(/every division/)
    expect(m.update).not.toHaveBeenCalled()
  })

  it("lets a restricted user move a contract only between their own divisions", async () => {
    m.scopeDivisionIds = ["d-recon"]
    await expect(
      setContractVendorDivision({ contractId: "c-own", vendorDivisionId: "d-spine" }),
    ).rejects.toThrow(/your own divisions/)
    expect(m.update).not.toHaveBeenCalled()

    await setContractVendorDivision({ contractId: "c-own", vendorDivisionId: "d-recon" })
    expect(m.update).toHaveBeenCalledWith({
      where: { id: "c-own", vendorId: "v1" },
      data: { vendorDivisionId: "d-recon" },
    })
  })

  it("requires the vendor-admin (settings.manage) gate and the mutate gate", async () => {
    m.requireCan.mockRejectedValueOnce(new Error("Settings access requires a Super User"))
    await expect(
      setContractVendorDivision({ contractId: "c-own", vendorDivisionId: "d-recon" }),
    ).rejects.toThrow(/Super User/)
    expect(m.requireCan).toHaveBeenCalledWith("settings.manage")

    m.requireCanMutate.mockRejectedValueOnce(new Error("Your access is read-only"))
    await expect(
      setContractVendorDivision({ contractId: "c-own", vendorDivisionId: "d-recon" }),
    ).rejects.toThrow(/read-only/)
    expect(m.update).not.toHaveBeenCalled()
  })

  it("refuses another vendor's division", async () => {
    await expect(
      setContractVendorDivision({ contractId: "c-own", vendorDivisionId: "d-other" }),
    ).rejects.toThrow("Division not found")
    expect(m.update).not.toHaveBeenCalled()
  })

  it("refuses foreign contracts and grouped contracts the vendor does not own as primary", async () => {
    for (const contractId of ["c-foreign", "c-grouped"]) {
      await expect(
        setContractVendorDivision({ contractId, vendorDivisionId: "d-recon" }),
      ).rejects.toThrow("Contract not found")
    }
    expect(m.update).not.toHaveBeenCalled()
  })
})

describe("setVendorDivisions keeps division ids stable", () => {
  it("updates existing rows by id, upserts new rows by code, and deletes nothing that is kept", async () => {
    await setVendorDivisions([
      { id: "d-recon", name: "Reconstruction", code: "RECON", categories: ["Ortho-Joints"] },
      { id: "d-ins", name: "Instruments", code: "INS" },
      { name: "Spine", code: "SPINE" },
    ])
    expect(m.txDeleteMany).not.toHaveBeenCalled()
    expect(m.txUpdate).toHaveBeenCalledWith({
      where: { id: "d-recon", vendorId: "v1" },
      data: { name: "Reconstruction", code: "RECON", categories: ["Ortho-Joints"] },
    })
    expect(m.txUpsert).toHaveBeenCalledTimes(1)
    expect(m.txUpsert.mock.calls[0][0]).toEqual({
      where: { vendorId_code: { vendorId: "v1", code: "SPINE" } },
      update: { name: "Spine", categories: [] },
      create: { vendorId: "v1", name: "Spine", code: "SPINE", categories: [] },
    })
  })

  it("renaming a division's code keeps its id instead of deleting and recreating it", async () => {
    await setVendorDivisions([
      { id: "d-recon", name: "Recon", code: "JOINTS" },
      { id: "d-ins", name: "Instruments", code: "INS" },
    ])
    expect(m.txDeleteMany).not.toHaveBeenCalled()
    expect(m.txUpsert).not.toHaveBeenCalled()
    expect(m.txUpdate).toHaveBeenLastCalledWith({
      where: { id: "d-ins", vendorId: "v1" },
      data: { name: "Instruments", code: "INS", categories: [] },
    })
    expect(m.txUpdate).toHaveBeenCalledWith({
      where: { id: "d-recon", vendorId: "v1" },
      data: { name: "Recon", code: "JOINTS", categories: [] },
    })
  })

  it("deletes a removed division that has nothing assigned", async () => {
    await setVendorDivisions([{ id: "d-recon", name: "Recon", code: "RECON" }])
    expect(m.txDeleteMany).toHaveBeenCalledWith({
      where: { vendorId: "v1", id: { in: ["d-ins"] } },
    })
  })

  it("refuses to delete a division that still has contracts assigned", async () => {
    m.vendorDivisions[1].contracts = 3
    await expect(
      setVendorDivisions([{ id: "d-recon", name: "Recon", code: "RECON" }]),
    ).rejects.toThrow(/still has contracts or prospective data assigned: "Instruments" \(3 contract\(s\)\)/)
    expect(m.txDeleteMany).not.toHaveBeenCalled()
  })

  it("refuses an id that is not one of the caller vendor's divisions", async () => {
    await expect(
      setVendorDivisions([{ id: "d-other", name: "X", code: "X" }]),
    ).rejects.toThrow("Division not found")
    expect(m.txUpdate).not.toHaveBeenCalled()
  })

  it("requires the mutate gate", async () => {
    m.requireCanMutate.mockRejectedValueOnce(new Error("Your access is read-only"))
    await expect(setVendorDivisions([{ name: "Recon", code: "RECON" }])).rejects.toThrow(/read-only/)
    expect(m.txUpsert).not.toHaveBeenCalled()
  })
})
