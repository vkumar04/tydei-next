import { describe, it, expect, vi, beforeEach } from "vitest"

const { updateMany, del, outsideUpdateMany, outsideDelete, transaction } = vi.hoisted(() => ({
  updateMany: vi.fn(),
  del: vi.fn(),
  outsideUpdateMany: vi.fn(),
  outsideDelete: vi.fn(),
  transaction: vi.fn(),
}))

vi.mock("@/lib/actions/auth", () => ({
  requireAdmin: vi.fn().mockResolvedValue({ user: { id: "admin-1" } }),
  requireAuth: vi.fn(),
  requireFacility: vi.fn(),
}))
vi.mock("@/lib/actions/auth-permissions", () => ({ requireCanMutate: vi.fn() }))
vi.mock("@/lib/auth/principal", () => ({ getPrincipal: vi.fn() }))
vi.mock("@/lib/db", () => {
  const tx = { productCategory: { updateMany, delete: del } }
  return {
    prisma: {
      productCategory: { updateMany: outsideUpdateMany, delete: outsideDelete },
      $transaction: async (fn: (t: typeof tx) => Promise<unknown>) => {
        transaction()
        return fn(tx)
      },
    },
  }
})

import { deleteCategory } from "@/lib/actions/categories"

beforeEach(() => {
  vi.clearAllMocks()
  updateMany.mockResolvedValue({ count: 2 })
  del.mockResolvedValue({})
})

describe("deleteCategory", () => {
  it("re-parents children and deletes inside one transaction", async () => {
    await deleteCategory("cat-1")
    expect(transaction).toHaveBeenCalledTimes(1)
    expect(updateMany).toHaveBeenCalledWith({
      where: { parentId: "cat-1" },
      data: { parentId: null },
    })
    expect(del).toHaveBeenCalledWith({ where: { id: "cat-1" } })
    expect(outsideUpdateMany).not.toHaveBeenCalled()
    expect(outsideDelete).not.toHaveBeenCalled()
  })

  it("propagates a failed delete so the transaction rolls back the re-parenting", async () => {
    del.mockRejectedValueOnce(new Error("FK"))
    await expect(deleteCategory("cat-1")).rejects.toThrow("FK")
  })
})
