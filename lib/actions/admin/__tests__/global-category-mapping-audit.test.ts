import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  findFirst: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  deleteMany: vi.fn(),
  logAudit: vi.fn(),
}))

vi.mock("@/lib/db", () => {
  const tx = {
    $executeRaw: vi.fn(async () => 0),
    categoryMapping: {
      findFirst: mocks.findFirst,
      create: mocks.create,
      update: mocks.update,
      deleteMany: mocks.deleteMany,
    },
  }
  return {
    prisma: {
      $transaction: vi.fn(async (fn: (client: typeof tx) => Promise<unknown>) => fn(tx)),
    },
  }
})
vi.mock("@/lib/actions/auth", () => ({
  requireAdmin: vi.fn(async () => ({ user: { id: "admin-1" } })),
}))
vi.mock("@/lib/audit", () => ({ logAudit: mocks.logAudit }))
vi.mock("next/cache", () => import("@/tests/setup/next-cache-mock"))

import { adminUpsertGlobalCategoryMapping } from "@/lib/actions/admin/category-mappings"

beforeEach(() => {
  vi.clearAllMocks()
  mocks.deleteMany.mockResolvedValue({ count: 0 })
})

describe("category_mapping.global_upserted audit row", () => {
  it("names the created mapping", async () => {
    mocks.findFirst.mockResolvedValue(null)
    mocks.create.mockResolvedValue({ id: "map-new" })
    const result = await adminUpsertGlobalCategoryMapping({
      cogCategory: "Ortho Implants",
      contractCategory: "Orthopedics",
    })
    expect(result.ok).toBe(true)
    expect(mocks.logAudit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "category_mapping.global_upserted", entityId: "map-new" }),
    )
  })

  it("names the updated mapping", async () => {
    mocks.findFirst.mockResolvedValue({ id: "map-old" })
    mocks.update.mockResolvedValue({ id: "map-old" })
    await adminUpsertGlobalCategoryMapping({
      cogCategory: "Ortho Implants",
      contractCategory: "Orthopedics",
    })
    expect(mocks.logAudit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "category_mapping.global_upserted", entityId: "map-old" }),
    )
  })
})
