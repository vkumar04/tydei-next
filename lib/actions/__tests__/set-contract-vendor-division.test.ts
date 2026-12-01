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
      fn({ vendorDivision: { deleteMany: m.txDeleteMany, upsert: m.txUpsert } }),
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
    divisionIds: undefined,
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
    { id: "d-other", vendorId: "v3" },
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

  it("clears the division back to all-divisions visibility", async () => {
    await setContractVendorDivision({ contractId: "c-own", vendorDivisionId: null })
    expect(m.update).toHaveBeenCalledWith({
      where: { id: "c-own", vendorId: "v1" },
      data: { vendorDivisionId: null },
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
  it("upserts by code and deletes only removed codes, so contract stamps and members survive a save", async () => {
    await setVendorDivisions([
      { name: "Recon", code: "RECON", categories: ["Ortho-Joints"] },
      { name: "Instruments", code: "INS" },
    ])
    expect(m.txDeleteMany).toHaveBeenCalledWith({
      where: { vendorId: "v1", code: { notIn: ["RECON", "INS"] } },
    })
    expect(m.txUpsert).toHaveBeenCalledTimes(2)
    expect(m.txUpsert.mock.calls[0][0]).toEqual({
      where: { vendorId_code: { vendorId: "v1", code: "RECON" } },
      update: { name: "Recon", categories: ["Ortho-Joints"] },
      create: { vendorId: "v1", name: "Recon", code: "RECON", categories: ["Ortho-Joints"] },
    })
  })
})
