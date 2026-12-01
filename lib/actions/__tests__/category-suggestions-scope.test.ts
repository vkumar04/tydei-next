import { describe, expect, it, vi } from "vitest"

const findMany = vi.hoisted(() => vi.fn(async (_args: unknown) => []))

vi.mock("@/lib/db", () => ({ prisma: { contract: { findMany } } }))
vi.mock("@/lib/actions/auth", () => ({
  requireFacility: vi.fn(async () => ({ facility: { id: "fac-1" }, user: { id: "u-1" } })),
}))

import { getCategorySuggestions } from "@/lib/actions/contracts/category-suggestions"

describe("getCategorySuggestions", () => {
  it("keeps the facility ownership OR alongside the category OR", async () => {
    await getCategorySuggestions({ category: "Spine" })

    expect(findMany).toHaveBeenCalledTimes(1)
    const args = findMany.mock.calls[0]?.[0] as {
      where: { AND: unknown[]; OR: unknown[]; status: unknown }
    }
    const { where } = args
    expect(where.AND).toEqual([
      { OR: [{ facilityId: "fac-1" }, { contractFacilities: { some: { facilityId: "fac-1" } } }] },
    ])
    expect(where.status).toEqual({ in: ["active", "expiring"] })
    expect(where.OR).toEqual([
      { terms: { some: { appliesTo: "specific_category", categories: { has: "Spine" } } } },
      { productCategory: { name: "Spine" } },
    ])
  })
})
