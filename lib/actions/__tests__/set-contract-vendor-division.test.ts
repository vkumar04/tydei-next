import { describe, it, expect, vi, beforeEach } from "vitest"
import { matchesWhere } from "@/tests/helpers/match-where"

const m = vi.hoisted(() => ({
  contracts: [] as Record<string, unknown>[],
  divisions: [] as Record<string, unknown>[],
  update: vi.fn(),
  updateMany: vi.fn(),
  rematch: vi.fn(),
  executeRaw: vi.fn(),
  invalidate: vi.fn(),
  order: [] as string[],
  pending: [] as Record<string, unknown>[],
  alerts: [] as Record<string, unknown>[],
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
      updateMany: m.updateMany,
    },
    $transaction: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) =>
      fn({
        $executeRaw: m.executeRaw,
        contract: { updateMany: m.updateMany },
        pendingContract: {
          findMany: vi.fn(async ({ where }: { where: Record<string, unknown> }) =>
            m.pending.filter((p) => matchesWhere(p, where)),
          ),
          updateMany: vi.fn(
            async ({ where, data }: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
              const hits = m.pending.filter((p) => matchesWhere(p, where))
              for (const p of hits) Object.assign(p, data)
              m.order.push("pending.updateMany")
              return { count: hits.length }
            },
          ),
        },
        alert: {
          findMany: vi.fn(async ({ where }: { where: Record<string, unknown> }) =>
            m.alerts.filter((a) => matchesWhere(a, where)),
          ),
          updateMany: vi.fn(
            async ({ where, data }: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
              const hits = m.alerts.filter((a) => matchesWhere(a, where))
              for (const a of hits) Object.assign(a, data)
              return { count: hits.length }
            },
          ),
        },
        vendorDivision: {
          findFirst: vi.fn(async ({ where }: { where: Record<string, unknown> }) => {
            m.order.push("division.findFirst")
            return m.divisions.find((d) => matchesWhere(d, where)) ?? null
          }),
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
vi.mock("@/lib/actions/analytics/_cache", () => ({ invalidateVendorAnalytics: m.invalidate }))
vi.mock("@/lib/audit", () => ({ logAudit: m.logAudit }))
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }))
vi.mock("@/lib/cog/vendor-cog-recompute", () => ({ rematchVendorCogForVendors: m.rematch }))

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
  m.rematch.mockImplementation(async () => {
    m.order.push("rematch")
    return []
  })
  m.invalidate.mockImplementation(async () => {
    m.order.push("invalidate")
  })
  m.executeRaw.mockImplementation(async (strings: TemplateStringsArray, ...values: unknown[]) => {
    m.order.push(`lock:${strings.join("?").trim()}:${values.join(",")}`)
    return 1
  })
  m.order = []
  m.pending = []
  m.alerts = []
  m.updateMany.mockImplementation(
    async ({ where, data }: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
      const hits = m.contracts.filter((c) => matchesWhere(c, where))
      for (const c of hits) Object.assign(c, data)
      m.order.push("contract.updateMany")
      return { count: hits.length }
    },
  )
  m.vendorDivisions = [
    { id: "d-recon", vendorId: "v1", code: "RECON", name: "Recon", contracts: 0, pendingContracts: 0 },
    { id: "d-ins", vendorId: "v1", code: "INS", name: "Instruments", contracts: 0, pendingContracts: 0 },
  ]
})

function contract(id: string) {
  const row = m.contracts.find((c) => c.id === id)
  if (!row) throw new Error(`no contract ${id}`)
  return row
}

describe("setContractVendorDivision — super (unrestricted) keeps the settings.manage path", () => {
  it("assigns one of the vendor's divisions to its own contract, audits it and re-matches vendor COG", async () => {
    const res = await setContractVendorDivision({ contractId: "c-own", vendorDivisionId: "d-recon" })
    expect(res).toEqual({
      ok: true,
      data: { contractId: "c-own", vendorDivisionId: "d-recon", refreshIncomplete: false },
    })
    expect(m.requireCan).toHaveBeenCalledWith("settings.manage")
    expect(contract("c-own").vendorDivisionId).toBe("d-recon")
    expect(m.logAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "contract.division_set",
        entityId: "c-own",
        metadata: {
          from: null,
          to: "d-recon",
          restricted: false,
          movedSubmissionIds: [],
          movedAlertIds: [],
        },
      }),
    )
    expect(m.rematch).toHaveBeenCalledWith(["v1"], {
      action: "setContractVendorDivision",
      contractId: "c-own",
    })
  })

  it("lets an unrestricted user clear the division back to all-divisions visibility", async () => {
    contract("c-own").vendorDivisionId = "d-recon"
    const res = await setContractVendorDivision({ contractId: "c-own", vendorDivisionId: null })
    expect(res.ok).toBe(true)
    expect(contract("c-own").vendorDivisionId).toBeNull()
  })

  it("refuses an unrestricted caller without settings.manage", async () => {
    m.requireCan.mockImplementation(async (perm: string) => {
      if (perm === "settings.manage") {
        const { AccessDeniedError } = await import("@/lib/auth/access-error")
        throw new AccessDeniedError("Settings access requires a Super User")
      }
      return { tier: "admin", side: "vendor" }
    })
    const res = await setContractVendorDivision({ contractId: "c-own", vendorDivisionId: "d-recon" })
    expect(res).toMatchObject({ ok: false, error: expect.stringMatching(/Super User/) })
    expect(m.updateMany).not.toHaveBeenCalled()
  })

  it("returns only a refresh flag when the vendor COG re-match fails", async () => {
    m.rematch.mockResolvedValue([{ step: "vendor-cog-rematch (vendor v1)", reason: "x" }])
    const res = await setContractVendorDivision({ contractId: "c-own", vendorDivisionId: "d-recon" })
    expect(res).toEqual({
      ok: true,
      data: { contractId: "c-own", vendorDivisionId: "d-recon", refreshIncomplete: true },
    })
  })

  it("refuses another vendor's division", async () => {
    const res = await setContractVendorDivision({ contractId: "c-own", vendorDivisionId: "d-other" })
    expect(res).toEqual({ ok: false, error: "Division not found" })
    expect(m.updateMany).not.toHaveBeenCalled()
  })

  it("refuses foreign contracts and grouped contracts the vendor does not own as primary", async () => {
    for (const contractId of ["c-foreign", "c-grouped"]) {
      const res = await setContractVendorDivision({ contractId, vendorDivisionId: "d-recon" })
      expect(res).toEqual({ ok: false, error: "Contract not found" })
    }
    expect(m.updateMany).not.toHaveBeenCalled()
  })
})

describe("setContractVendorDivision — restricted user in two or more divisions", () => {
  beforeEach(() => {
    m.scopeDivisionIds = ["d-recon", "d-spine"]
    m.requireCan.mockImplementation(async (perm: string) => {
      if (perm === "settings.manage") throw new Error("settings.manage must not be required here")
      return { tier: "admin", side: "vendor" }
    })
    m.contracts.push(
      { id: "c-recon", vendorId: "v1", additionalVendorIds: [], vendorDivisionId: "d-recon" },
      { id: "c-trauma", vendorId: "v1", additionalVendorIds: [], vendorDivisionId: "d-trauma" },
    )
    m.divisions.push({ id: "d-trauma", vendorId: "v1" })
  })

  it("moves a contract already in one of their divisions into another of their own, without settings.manage", async () => {
    const res = await setContractVendorDivision({ contractId: "c-recon", vendorDivisionId: "d-spine" })
    expect(res).toEqual({
      ok: true,
      data: { contractId: "c-recon", vendorDivisionId: "d-spine", refreshIncomplete: false },
    })
    expect(m.requireCanMutate).toHaveBeenCalled()
    expect(m.requireCan).not.toHaveBeenCalledWith("settings.manage")
    expect(contract("c-recon").vendorDivisionId).toBe("d-spine")
    const where = m.updateMany.mock.calls[0][0].where
    expect(where.AND).toContainEqual({ vendorDivisionId: "d-recon" })
    expect(m.logAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        metadata: {
          from: "d-recon",
          to: "d-spine",
          restricted: true,
          movedSubmissionIds: [],
          movedAlertIds: [],
        },
      }),
    )
    expect(m.rematch).toHaveBeenCalledTimes(1)
  })

  it("refuses clearing the division", async () => {
    const res = await setContractVendorDivision({ contractId: "c-recon", vendorDivisionId: null })
    expect(res).toMatchObject({ ok: false, error: expect.stringMatching(/every division/) })
    expect(m.updateMany).not.toHaveBeenCalled()
  })

  it("refuses moving an undivisioned contract", async () => {
    const res = await setContractVendorDivision({ contractId: "c-own", vendorDivisionId: "d-recon" })
    expect(res).toMatchObject({ ok: false, error: expect.stringMatching(/every division can see/) })
    expect(contract("c-own").vendorDivisionId).toBeNull()
    expect(m.updateMany).not.toHaveBeenCalled()
  })

  it("refuses moving into a division they are not in", async () => {
    const res = await setContractVendorDivision({ contractId: "c-recon", vendorDivisionId: "d-trauma" })
    expect(res).toMatchObject({ ok: false, error: expect.stringMatching(/your own divisions/) })
    expect(m.updateMany).not.toHaveBeenCalled()
  })

  it("never finds a contract in a division they are not in, so it cannot be moved out", async () => {
    const res = await setContractVendorDivision({ contractId: "c-trauma", vendorDivisionId: "d-recon" })
    expect(res).toEqual({ ok: false, error: "Contract not found" })
    expect(contract("c-trauma").vendorDivisionId).toBe("d-trauma")
    expect(m.updateMany).not.toHaveBeenCalled()
  })

  it("refuses a grouped contract the vendor is only secondary on", async () => {
    contract("c-grouped").vendorDivisionId = "d-recon"
    const res = await setContractVendorDivision({ contractId: "c-grouped", vendorDivisionId: "d-spine" })
    expect(res).toEqual({ ok: false, error: "Contract not found" })
  })

  it("refuses a read-only caller before reading anything", async () => {
    const { AccessDeniedError } = await import("@/lib/auth/access-error")
    m.requireCanMutate.mockRejectedValueOnce(new AccessDeniedError("Your access is read-only"))
    const res = await setContractVendorDivision({ contractId: "c-recon", vendorDivisionId: "d-spine" })
    expect(res).toMatchObject({ ok: false, error: expect.stringMatching(/read-only/) })
    expect(m.updateMany).not.toHaveBeenCalled()
  })

  it("refuses when the contract left their divisions between the read and the write", async () => {
    m.updateMany.mockResolvedValueOnce({ count: 0 })
    const res = await setContractVendorDivision({ contractId: "c-recon", vendorDivisionId: "d-spine" })
    expect(res).toMatchObject({ ok: false, error: expect.stringMatching(/changed since you opened it/) })
    expect(m.logAudit).not.toHaveBeenCalled()
    expect(m.rematch).not.toHaveBeenCalled()
  })

  it("never returns raw error text for an unexpected failure", async () => {
    m.updateMany.mockRejectedValueOnce(new Error("connection reset by 10.0.0.5"))
    const res = await setContractVendorDivision({ contractId: "c-recon", vendorDivisionId: "d-spine" })
    expect(res).toEqual({ ok: false, error: "Could not update the contract division." })
  })

  it("moves the approved submission and its decision alerts with the contract", async () => {
    m.pending.push(
      { id: "pc-approved", vendorId: "v1", approvedContractId: "c-recon", vendorDivisionId: "d-recon" },
      { id: "pc-other", vendorId: "v1", approvedContractId: "c-other", vendorDivisionId: "d-recon" },
    )
    m.alerts.push(
      {
        id: "al-1",
        vendorId: "v1",
        portalType: "vendor",
        alertType: "submission_decision",
        metadata: { pending_contract_id: "pc-approved", vendor_division_id: "d-recon", dedupeKey: "k" },
      },
      {
        id: "al-2",
        vendorId: "v1",
        portalType: "vendor",
        alertType: "submission_decision",
        metadata: { pending_contract_id: "pc-other", vendor_division_id: "d-recon" },
      },
    )
    const res = await setContractVendorDivision({ contractId: "c-recon", vendorDivisionId: "d-spine" })
    expect(res.ok).toBe(true)
    expect(m.pending[0].vendorDivisionId).toBe("d-spine")
    expect(m.pending[1].vendorDivisionId).toBe("d-recon")
    expect(m.alerts[0].metadata).toEqual({
      pending_contract_id: "pc-approved",
      vendor_division_id: "d-spine",
      dedupeKey: "k",
    })
    expect((m.alerts[1].metadata as Record<string, unknown>).vendor_division_id).toBe("d-recon")
    expect(m.logAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        metadata: expect.objectContaining({
          movedSubmissionIds: ["pc-approved"],
          movedAlertIds: ["al-1"],
        }),
      }),
    )
  })

  it("locks the target division before checking it and writing, and re-matches before invalidating", async () => {
    await setContractVendorDivision({ contractId: "c-recon", vendorDivisionId: "d-spine" })
    const lockAt = m.order.findIndex((o) => o.startsWith("lock:") && o.includes("FOR SHARE") && o.endsWith("d-spine,v1"))
    expect(lockAt).toBeGreaterThanOrEqual(0)
    expect(lockAt).toBeLessThan(m.order.indexOf("division.findFirst"))
    expect(m.order.indexOf("division.findFirst")).toBeLessThan(m.order.indexOf("contract.updateMany"))
    expect(m.order.indexOf("rematch")).toBeLessThan(m.order.indexOf("invalidate"))
  })

  it("reports success when the write committed but cache invalidation fails", async () => {
    m.invalidate.mockRejectedValueOnce(new Error("cache down"))
    const res = await setContractVendorDivision({ contractId: "c-recon", vendorDivisionId: "d-spine" })
    expect(res).toEqual({
      ok: true,
      data: { contractId: "c-recon", vendorDivisionId: "d-spine", refreshIncomplete: false },
    })
  })

  it("guards the write on the division it read, so a concurrent move is refused", async () => {
    const original = m.contracts.find((c) => c.id === "c-recon")
    m.updateMany.mockImplementationOnce(
      async ({ where }: { where: Record<string, unknown> }) => {
        if (original) original.vendorDivisionId = "d-spine"
        return { count: m.contracts.filter((c) => matchesWhere(c, where)).length }
      },
    )
    const res = await setContractVendorDivision({ contractId: "c-recon", vendorDivisionId: "d-spine" })
    expect(res).toMatchObject({ ok: false, error: expect.stringMatching(/changed since you opened it/) })
    expect(m.logAudit).not.toHaveBeenCalled()
  })

  it("a restricted user in a single division cannot move anything", async () => {
    m.scopeDivisionIds = ["d-recon"]
    const res = await setContractVendorDivision({ contractId: "c-recon", vendorDivisionId: "d-spine" })
    expect(res).toMatchObject({ ok: false, error: expect.stringMatching(/your own divisions/) })
    expect(m.updateMany).not.toHaveBeenCalled()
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
