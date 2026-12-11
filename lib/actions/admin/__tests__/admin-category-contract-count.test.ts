import { describe, expect, it, vi } from "vitest"

const categoryFindMany = vi.fn()

vi.mock("@/lib/db", () => ({
  prisma: { productCategory: { findMany: (a: unknown) => categoryFindMany(a) } },
}))
vi.mock("@/lib/actions/auth", () => ({ requireAdmin: vi.fn().mockResolvedValue({}) }))
vi.mock("@/lib/serialize", () => ({ serialize: <T,>(v: T) => v }))
vi.mock("next/cache", () => import("@/tests/setup/next-cache-mock"))

import { adminListCategories } from "@/lib/actions/admin/categories"

describe("adminListCategories contract count", () => {
  it("counts distinct contracts across the primary category and the category links", async () => {
    categoryFindMany.mockResolvedValue([
      {
        id: "c1",
        name: "Ortho",
        description: null,
        facilityId: null,
        createdAt: new Date("2026-01-01T00:00:00Z"),
        facility: null,
        contracts: [{ id: "k1" }, { id: "k2" }],
        contractCategories: [{ contractId: "k2" }, { contractId: "k3" }],
      },
    ])
    const rows = await adminListCategories()
    expect(rows[0]?.contractCount).toBe(3)
  })
})
