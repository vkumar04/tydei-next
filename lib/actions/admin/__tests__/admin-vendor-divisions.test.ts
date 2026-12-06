import { describe, it, expect, vi, beforeEach } from "vitest"
import { Prisma } from "@/lib/generated/prisma/client"

const m = vi.hoisted(() => ({
  requireAdmin: vi.fn(),
  requireVendor: vi.fn(),
  vendorFindUnique: vi.fn(),
  divFindMany: vi.fn(),
  divFindFirst: vi.fn(),
  divCreate: vi.fn(),
  divUpdate: vi.fn(),
  divDeleteMany: vi.fn(),
  queryRaw: vi.fn(),
  assertDeletable: vi.fn(),
  logAudit: vi.fn(),
  calls: [] as string[],
}))

vi.mock("@/lib/actions/auth", () => ({
  requireAdmin: m.requireAdmin,
  requireVendor: m.requireVendor,
}))
vi.mock("@/lib/divisions/delete-guard", () => ({
  assertDivisionsDeletable: (...a: unknown[]) => {
    m.calls.push("guard")
    return m.assertDeletable(...a)
  },
}))
vi.mock("@/lib/db", () => {
  const vendorDivision = {
    findMany: m.divFindMany,
    findFirst: (...a: unknown[]) => {
      m.calls.push("read")
      return m.divFindFirst(...a)
    },
    create: m.divCreate,
    update: m.divUpdate,
    deleteMany: (...a: unknown[]) => {
      m.calls.push("delete")
      return m.divDeleteMany(...a)
    },
  }
  const tx = {
    vendorDivision,
    $queryRaw: (...a: unknown[]) => {
      m.calls.push("lock")
      return m.queryRaw(...a)
    },
  }
  return {
    prisma: {
      vendor: { findUnique: m.vendorFindUnique },
      vendorDivision: {
        ...vendorDivision,
        deleteMany: () => {
          throw new Error("delete must run inside the transaction")
        },
      },
      $transaction: (fn: (t: unknown) => Promise<unknown>) => fn(tx),
    },
  }
})
vi.mock("@/lib/audit", () => ({ logAudit: (...a: unknown[]) => m.logAudit(...a) }))
vi.mock("@/lib/serialize", () => ({ serialize: <T,>(v: T) => v }))

import {
  adminCreateVendorDivision,
  adminDeleteVendorDivision,
  adminListVendorDivisions,
  adminRenameVendorDivision,
} from "@/lib/actions/admin/vendor-divisions"

beforeEach(() => {
  vi.clearAllMocks()
  m.calls.length = 0
  vi.spyOn(console, "error").mockImplementation(() => {})
  m.requireAdmin.mockResolvedValue({ user: { id: "admin-1" } })
  m.requireVendor.mockRejectedValue(new Error("admin actions must not use the session vendor"))
  m.vendorFindUnique.mockResolvedValue({ id: "v-1", name: "Stryker" })
  m.queryRaw.mockResolvedValue([])
  m.assertDeletable.mockResolvedValue(undefined)
})

describe("admin vendor divisions", () => {
  it("every action is admin-only", async () => {
    m.requireAdmin.mockRejectedValue(new Error("forbidden"))
    await expect(adminListVendorDivisions("v-1")).rejects.toThrow(/forbidden/)
    expect((await adminCreateVendorDivision({ vendorId: "v-1", name: "A", code: "A" })).ok).toBe(false)
    expect((await adminRenameVendorDivision({ vendorId: "v-1", divisionId: "d-1", name: "B" })).ok).toBe(false)
    expect((await adminDeleteVendorDivision({ vendorId: "v-1", divisionId: "d-1" })).ok).toBe(false)
    expect(m.divCreate).not.toHaveBeenCalled()
    expect(m.divUpdate).not.toHaveBeenCalled()
    expect(m.divDeleteMany).not.toHaveBeenCalled()
  })

  it("lists the given vendor's divisions with counts", async () => {
    m.divFindMany.mockResolvedValue([
      {
        id: "d-1",
        name: "Joints",
        code: "JNT",
        categories: [],
        isDefault: false,
        _count: { members: 2, contracts: 3, pendingContracts: 1 },
      },
    ])
    const rows = await adminListVendorDivisions("v-1")
    expect(m.divFindMany.mock.calls[0]?.[0]).toMatchObject({ where: { vendorId: "v-1" } })
    expect(rows[0]).toMatchObject({ memberCount: 2, contractCount: 3, submissionCount: 1 })
  })

  it("creates under the vendorId it was given, trims input and audits", async () => {
    m.divCreate.mockResolvedValue({ id: "d-9", name: "Spine", code: "SPN" })
    const res = await adminCreateVendorDivision({ vendorId: "v-1", name: " Spine ", code: " SPN " })
    expect(res).toEqual({ ok: true, data: { id: "d-9", name: "Spine", code: "SPN" } })
    expect(m.divCreate.mock.calls[0]?.[0]).toMatchObject({
      data: { vendorId: "v-1", name: "Spine", code: "SPN", categories: [] },
    })
    expect(m.requireVendor).not.toHaveBeenCalled()
    expect(m.logAudit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "vendor_division.created", entityId: "d-9" }),
    )
  })

  it("refuses an unknown vendor and a duplicate code", async () => {
    m.vendorFindUnique.mockResolvedValueOnce(null)
    expect(await adminCreateVendorDivision({ vendorId: "v-x", name: "A", code: "A" })).toMatchObject({
      ok: false,
      error: "Vendor not found",
    })
    m.divCreate.mockRejectedValueOnce(
      new Prisma.PrismaClientKnownRequestError("dup", { code: "P2002", clientVersion: "7" }),
    )
    expect(await adminCreateVendorDivision({ vendorId: "v-1", name: "A", code: "JNT" })).toMatchObject({
      ok: false,
      error: expect.stringMatching(/code "JNT" already exists/),
    })
  })

  it("renames in place: same id, scoped to the vendor, only the name changes", async () => {
    m.divFindFirst.mockResolvedValue({ name: "Joints" })
    m.divUpdate.mockResolvedValue({ id: "d-1", name: "Joint Recon", code: "JNT" })
    const res = await adminRenameVendorDivision({ vendorId: "v-1", divisionId: "d-1", name: "Joint Recon" })
    expect(res).toEqual({ ok: true, data: { id: "d-1", name: "Joint Recon", code: "JNT" } })
    expect(m.divFindFirst.mock.calls[0]?.[0]).toMatchObject({ where: { id: "d-1", vendorId: "v-1" } })
    expect(m.divUpdate.mock.calls[0]?.[0]).toMatchObject({
      where: { id: "d-1", vendorId: "v-1" },
      data: { name: "Joint Recon" },
    })
    expect(Object.keys(m.divUpdate.mock.calls[0]?.[0].data)).toEqual(["name"])
    expect(m.logAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "vendor_division.renamed",
        metadata: expect.objectContaining({ changes: { name: { from: "Joints", to: "Joint Recon" } } }),
      }),
    )
  })

  it("does not rename another vendor's division", async () => {
    m.divFindFirst.mockResolvedValue(null)
    const res = await adminRenameVendorDivision({ vendorId: "v-2", divisionId: "d-1", name: "X" })
    expect(res).toMatchObject({ ok: false, error: "Division not found" })
    expect(m.divUpdate).not.toHaveBeenCalled()
  })

  it("deletes through assertDivisionsDeletable inside the transaction", async () => {
    m.divFindFirst.mockResolvedValue({ id: "d-1", name: "Joints", code: "JNT" })
    m.divDeleteMany.mockResolvedValue({ count: 1 })
    const res = await adminDeleteVendorDivision({ vendorId: "v-1", divisionId: "d-1" })
    expect(res.ok).toBe(true)
    expect(m.calls).toEqual(["lock", "read", "guard", "delete"])
    expect(m.assertDeletable.mock.calls[0]?.slice(1)).toEqual(["v-1", ["d-1"]])
    expect(m.divDeleteMany.mock.calls[0]?.[0]).toEqual({ where: { id: "d-1", vendorId: "v-1" } })
    expect(m.logAudit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "vendor_division.deleted", entityId: "d-1" }),
    )
  })

  it("returns the guard's refusal and deletes nothing", async () => {
    m.divFindFirst.mockResolvedValue({ id: "d-1", name: "Joints", code: "JNT" })
    m.assertDeletable.mockRejectedValue(new Error("Cannot delete a division that still has contracts"))
    const res = await adminDeleteVendorDivision({ vendorId: "v-1", divisionId: "d-1" })
    expect(res).toMatchObject({ ok: false, error: expect.stringMatching(/still has contracts/) })
    expect(m.divDeleteMany).not.toHaveBeenCalled()
    expect(m.logAudit).not.toHaveBeenCalled()
  })
})
