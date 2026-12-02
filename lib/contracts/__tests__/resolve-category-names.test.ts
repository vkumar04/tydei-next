import { describe, it, expect, vi } from "vitest"

vi.mock("@/lib/db", () => ({
  prisma: {
    productCategory: {
      findMany: vi.fn(),
    },
  },
}))

import { resolveCategoryIdsToNames } from "@/lib/contracts/resolve-category-names"
import { prisma } from "@/lib/db"

describe("resolveCategoryIdsToNames", () => {
  it("returns empty array for null / undefined / empty inputs", async () => {
    expect(await resolveCategoryIdsToNames(null, "fac-1")).toEqual([])
    expect(await resolveCategoryIdsToNames(undefined, "fac-1")).toEqual([])
    expect(await resolveCategoryIdsToNames([], "fac-1")).toEqual([])
  })

  it("resolves IDs to names via ProductCategory lookup", async () => {
    ;(prisma.productCategory.findMany as any).mockResolvedValueOnce([
      { id: "cat-id-1", name: "Ortho-Extremity" },
      { id: "cat-id-2", name: "Sports Med" },
    ])
    const result = await resolveCategoryIdsToNames(["cat-id-1", "cat-id-2"], "fac-1")
    expect(result).toEqual(["Ortho-Extremity", "Sports Med"])
  })

  it("preserves input order even when DB returns results in different order", async () => {
    ;(prisma.productCategory.findMany as any).mockResolvedValueOnce([
      { id: "b", name: "B-name" },
      { id: "a", name: "A-name" },
    ])
    const result = await resolveCategoryIdsToNames(["a", "b"], "fac-1")
    expect(result).toEqual(["A-name", "B-name"])
  })

  it("de-dupes repeated IDs", async () => {
    ;(prisma.productCategory.findMany as any).mockResolvedValueOnce([
      { id: "x", name: "X-name" },
    ])
    const result = await resolveCategoryIdsToNames(["x", "x", "x"], "fac-1")
    expect(result).toEqual(["X-name"])
  })

  it("passes through unchanged when nothing matches (legacy already-names input)", async () => {
    ;(prisma.productCategory.findMany as any).mockResolvedValueOnce([])
    const result = await resolveCategoryIdsToNames(["Ortho-Extremity", "Sports Med"], "fac-1")
    expect(result).toEqual(["Ortho-Extremity", "Sports Med"])
  })

  it("only resolves categories visible to the given facility (own + global)", async () => {
    vi.mocked(prisma.productCategory.findMany).mockResolvedValueOnce([])
    await resolveCategoryIdsToNames(["foreign-private"], "fac-1")
    expect(vi.mocked(prisma.productCategory.findMany).mock.calls.at(-1)?.[0]).toEqual({
      where: {
        AND: [
          { id: { in: ["foreign-private"] } },
          { OR: [{ facilityId: "fac-1" }, { facilityId: null }] },
        ],
      },
      select: { id: true, name: true },
    })
  })

  it("with no facility only resolves global categories", async () => {
    vi.mocked(prisma.productCategory.findMany).mockResolvedValueOnce([])
    await resolveCategoryIdsToNames(["x"], null)
    expect(vi.mocked(prisma.productCategory.findMany).mock.calls.at(-1)?.[0]?.where).toEqual({
      AND: [{ id: { in: ["x"] } }, { facilityId: null }],
    })
  })

  it("partial-match: unresolved IDs fall through, matched IDs get names", async () => {
    ;(prisma.productCategory.findMany as any).mockResolvedValueOnce([
      { id: "real-id", name: "Real Name" },
    ])
    const result = await resolveCategoryIdsToNames(["real-id", "stale-id"], "fac-1")
    expect(result).toEqual(["Real Name", "stale-id"])
  })
})
