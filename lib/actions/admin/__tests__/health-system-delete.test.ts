import { describe, it, expect, vi, beforeEach } from "vitest"

const { requireAdminMock, hsFindUnique, hsDelete, queryRaw, logAudit, calls } = vi.hoisted(() => ({
  requireAdminMock: vi.fn(),
  hsFindUnique: vi.fn(),
  hsDelete: vi.fn(),
  queryRaw: vi.fn(),
  logAudit: vi.fn(),
  calls: [] as string[],
}))

vi.mock("@/lib/actions/auth", () => ({ requireAdmin: requireAdminMock }))
vi.mock("@/lib/db", () => {
  const tx = {
    $queryRaw: (...a: unknown[]) => {
      calls.push("lock")
      return queryRaw(...a)
    },
    healthSystem: {
      findUnique: (...a: unknown[]) => {
        calls.push("read")
        return hsFindUnique(...a)
      },
      delete: (...a: unknown[]) => {
        calls.push("delete")
        return hsDelete(...a)
      },
    },
  }
  return {
    prisma: {
      healthSystem: {
        delete: () => {
          throw new Error("delete must run inside the transaction")
        },
      },
      $transaction: (fn: (t: unknown) => Promise<unknown>) => fn(tx),
    },
  }
})
vi.mock("@/lib/audit", () => ({ logAudit: (...a: unknown[]) => logAudit(...a) }))

import { adminDeleteHealthSystem } from "@/lib/actions/admin/health-systems"

beforeEach(() => {
  vi.clearAllMocks()
  calls.length = 0
  vi.spyOn(console, "error").mockImplementation(() => {})
  requireAdminMock.mockResolvedValue({ user: { id: "admin-1" } })
  queryRaw.mockResolvedValue([])
  hsDelete.mockResolvedValue({})
})

const system = (facilities: number) => ({
  id: "hs-1",
  name: "QA Health",
  code: "QAH",
  _count: { facilities },
})

describe("adminDeleteHealthSystem", () => {
  it("is admin-only", async () => {
    requireAdminMock.mockRejectedValue(new Error("forbidden"))
    const res = await adminDeleteHealthSystem({ id: "hs-1", confirmName: "QA Health" })
    expect(res.ok).toBe(false)
    expect(hsFindUnique).not.toHaveBeenCalled()
    expect(hsDelete).not.toHaveBeenCalled()
  })

  it("refuses while any facility belongs to it and names the count", async () => {
    hsFindUnique.mockResolvedValue(system(2))
    const res = await adminDeleteHealthSystem({ id: "hs-1", confirmName: "QA Health" })
    expect(res).toMatchObject({
      ok: false,
      error: expect.stringMatching(/2 facilities still belong to it/),
    })
    expect(hsDelete).not.toHaveBeenCalled()
    expect(logAudit).not.toHaveBeenCalled()
  })

  it("refuses when the typed name does not match", async () => {
    hsFindUnique.mockResolvedValue(system(0))
    const res = await adminDeleteHealthSystem({ id: "hs-1", confirmName: "QA" })
    expect(res).toMatchObject({ ok: false, error: expect.stringMatching(/Deletion not confirmed/) })
    expect(hsDelete).not.toHaveBeenCalled()
  })

  it("locks the row, re-reads the facility count, deletes and audits", async () => {
    hsFindUnique.mockResolvedValue(system(0))
    const res = await adminDeleteHealthSystem({ id: "hs-1", confirmName: " QA Health " })
    expect(res).toEqual({ ok: true, data: { id: "hs-1", name: "QA Health" } })
    expect(calls).toEqual(["lock", "read", "delete"])
    expect(hsDelete).toHaveBeenCalledWith({ where: { id: "hs-1" } })
    expect(logAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: "admin-1",
        action: "health_system.deleted",
        entityType: "health_system",
        entityId: "hs-1",
        metadata: { name: "QA Health", code: "QAH" },
      }),
    )
  })

  it("reports a missing health system", async () => {
    hsFindUnique.mockResolvedValue(null)
    const res = await adminDeleteHealthSystem({ id: "hs-x", confirmName: "x" })
    expect(res).toMatchObject({ ok: false, error: "Health system not found" })
  })
})
