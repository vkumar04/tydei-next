import { describe, expect, it, vi, beforeEach } from "vitest"

const findManyMock = vi.fn()
const findFirstMock = vi.fn()
const createMock = vi.fn()

vi.mock("@/lib/db", () => ({
  prisma: {
    productCategory: {
      findMany: (a: unknown) => findManyMock(a as never),
      findFirst: (a: unknown) => findFirstMock(a as never),
      create: (a: unknown) => createMock(a as never),
    },
    categoryMapping: { findMany: async () => [] },
  },
}))

beforeEach(() => {
  findManyMock.mockReset()
  findFirstMock.mockReset()
  createMock.mockReset()
})

const scope = { facilityId: "fac-1" }

describe("resolveCategoryName", () => {
  it("trims + case-insensitive matches against existing names", async () => {
    findManyMock.mockResolvedValue([
      { id: "1", name: "Ortho-Extremity", facilityId: null },
      { id: "2", name: "Ortho-Sports Med", facilityId: null },
    ])
    const { resolveCategoryName } = await import("../resolve")
    expect(await resolveCategoryName("ortho-extremity", scope)).toBe("Ortho-Extremity")
    expect(await resolveCategoryName("  Ortho-Extremity  ", scope)).toBe(
      "Ortho-Extremity",
    )
    expect(await resolveCategoryName("ORTHO-SPORTS MED", scope)).toBe(
      "Ortho-Sports Med",
    )
  })

  it("collapses whitespace mismatches", async () => {
    findManyMock.mockResolvedValue([{ id: "1", name: "Ortho Extremity", facilityId: null }])
    const { resolveCategoryName } = await import("../resolve")
    expect(await resolveCategoryName("Ortho  Extremity", scope)).toBe(
      "Ortho Extremity",
    )
    expect(await resolveCategoryName("ortho   extremity", scope)).toBe(
      "Ortho Extremity",
    )
  })

  it("returns null for un-matched input and never coins a taxonomy row", async () => {
    findManyMock.mockResolvedValue([{ id: "1", name: "Ortho-Extremity", facilityId: null }])
    const { resolveCategoryName } = await import("../resolve")
    expect(await resolveCategoryName("Unknown Category", scope)).toBeNull()
    expect(createMock).not.toHaveBeenCalled()
  })

  it("returns null on empty / nullish input", async () => {
    const { resolveCategoryName } = await import("../resolve")
    expect(await resolveCategoryName(null, scope)).toBeNull()
    expect(await resolveCategoryName("", scope)).toBeNull()
    expect(await resolveCategoryName("   ", scope)).toBeNull()
  })
})

describe("resolveCategoryNamesBulk", () => {
  it("returns a Map keyed by normalized input → canonical name", async () => {
    findManyMock.mockResolvedValue([
      { id: "1", name: "Ortho-Extremity", facilityId: null },
      { id: "2", name: "Ortho-Sports Med", facilityId: null },
    ])
    const { resolveCategoryNamesBulk } = await import("../resolve")
    const result = await resolveCategoryNamesBulk(
      ["ortho-extremity", "Ortho-Extremity ", "ORTHO-SPORTS MED", null],
      scope,
    )
    expect(result.get("ortho-extremity")).toBe("Ortho-Extremity")
    expect(result.get("ortho-sports med")).toBe("Ortho-Sports Med")
  })

  it("omits unmatched names instead of creating global ProductCategory rows", async () => {
    findManyMock.mockResolvedValue([])
    const { resolveCategoryNamesBulk } = await import("../resolve")
    const result = await resolveCategoryNamesBulk(["Brand New", "Other"], scope)
    expect(result.size).toBe(0)
    expect(createMock).not.toHaveBeenCalled()
  })
})
