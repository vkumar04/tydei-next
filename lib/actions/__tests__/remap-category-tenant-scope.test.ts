import { describe, it, expect, vi, beforeEach } from "vitest"

type Call = { model: string; op: string; arg: unknown }

const { calls, counts } = vi.hoisted(() => ({
  calls: [] as Array<{ model: string; op: string; arg: unknown }>,
  counts: { contract: 0, contractProductCategory: 0 } as Record<string, number>,
}))

function result(model: string, op: string): unknown {
  if (op === "findMany") return []
  if (op === "updateMany" || op === "deleteMany") return { count: 0 }
  if (op === "count") return counts[model] ?? 0
  if (model === "productCategory" && op === "findFirst") return null
  if (model === "categoryMapping" && op === "findFirst") return null
  return {}
}

function recorder(): unknown {
  return new Proxy(
    {},
    {
      get: (_t, model: string) =>
        new Proxy(
          {},
          {
            get: (_m, op: string) => async (arg: unknown) => {
              calls.push({ model, op, arg })
              return result(model, op)
            },
          },
        ),
    },
  )
}

const { productCategoryFindFirst } = vi.hoisted(() => ({ productCategoryFindFirst: vi.fn() }))

vi.mock("@/lib/db", () => {
  const tx = recorder() as Record<string, Record<string, (a: unknown) => Promise<unknown>>>
  const txWithCategories = new Proxy(tx, {
    get: (t, model: string) =>
      model === "productCategory"
        ? new Proxy(t.productCategory, {
            get: (m, op: string) =>
              op === "findMany"
                ? async (arg: unknown) => {
                    calls.push({ model, op, arg })
                    return productCategoryFindFirst(arg)
                  }
                : m[op],
          })
        : t[model],
  })
  const prisma = new Proxy(recorder() as Record<string, unknown>, {
    get: (t, key: string) =>
      key === "$transaction"
        ? async (fn: (tx: unknown) => Promise<unknown>) => fn(txWithCategories)
        : t[key],
  })
  return { prisma }
})

vi.mock("@/lib/actions/auth", () => ({
  requireFacility: async () => ({ facility: { id: "f1" }, user: { id: "u1" } }),
}))
vi.mock("@/lib/actions/auth-permissions", () => ({ requireCanMutate: vi.fn(async () => ({})) }))
vi.mock("@/lib/cog/recompute", () => ({ recomputeMatchStatusesForVendor: vi.fn(async () => {}) }))
vi.mock("@/lib/contracts/refresh-metrics-for-vendor", () => ({
  refreshContractMetricsForVendor: vi.fn(async () => ({})),
}))
vi.mock("@/lib/actions/contracts/recompute-accrual", () => ({
  recomputeAccrualForContract: vi.fn(async () => ({})),
}))
const { upsertConfirmedCategoryMapping } = vi.hoisted(() => ({
  upsertConfirmedCategoryMapping: vi.fn(async (_tx: unknown, _input: unknown) => {}),
}))
vi.mock("@/lib/categories/resolve", () => ({
  upsertConfirmedCategoryMapping,
  loadConfirmedCategoryMap: vi.fn(async () => new Map()),
}))
vi.mock("next/cache", () => import("@/tests/setup/next-cache-mock"))

const OWN = { OR: [{ facilityId: "f1" }, { contractFacilities: { some: { facilityId: "f1" } } }] }

function find(model: string, op: string): Call[] {
  return calls.filter((c) => c.model === model && c.op === op)
}

beforeEach(() => {
  calls.length = 0
  counts.contract = 0
  counts.contractProductCategory = 0
  productCategoryFindFirst.mockReset()
  upsertConfirmedCategoryMapping.mockClear()
  productCategoryFindFirst
    .mockResolvedValueOnce([{ id: "cat-old", name: "Joints", facilityId: null }])
    .mockResolvedValueOnce([{ id: "cat-new", name: "Ortho", facilityId: "f1" }])
})

describe("remapCOGCategory — taxonomy retarget stays inside the caller's tenant", () => {
  it("only repoints contracts the caller owns", async () => {
    const { remapCOGCategory } = await import("@/lib/actions/cog-category-mapping")
    await remapCOGCategory({ cogCategory: "Joints", contractCategory: "Ortho" })

    expect(find("contract", "updateMany")[0]?.arg).toEqual({
      where: { productCategoryId: "cat-old", ...OWN },
      data: { productCategoryId: "cat-new" },
    })
    expect(find("contractProductCategory", "updateMany")[0]?.arg).toEqual({
      where: { productCategoryId: "cat-old", contract: OWN },
      data: { productCategoryId: "cat-new" },
    })
    expect(find("contractProductCategory", "findMany")[0]?.arg).toMatchObject({
      where: { productCategoryId: "cat-new", contract: OWN },
    })
  })

  it("looks categories up only within the caller's own + global scope", async () => {
    const { remapCOGCategory } = await import("@/lib/actions/cog-category-mapping")
    await remapCOGCategory({ cogCategory: "Joints", contractCategory: "Ortho" })

    const lookups = find("productCategory", "findMany")
    expect(lookups).toHaveLength(2)
    for (const l of lookups) {
      expect(l.arg).toMatchObject({
        where: { AND: [{ OR: [{ facilityId: "f1" }, { facilityId: null }] }, expect.anything()] },
      })
    }
  })

  it("never mutates the global ProductCategory taxonomy from a facility remap", async () => {
    const { remapCOGCategory } = await import("@/lib/actions/cog-category-mapping")
    await remapCOGCategory({ cogCategory: "Joints", contractCategory: "Ortho" })

    const taxonomyWrites = calls.filter(
      (c) => c.model === "productCategory" && !["findFirst", "findMany"].includes(c.op),
    )
    expect(taxonomyWrites).toEqual([])
  })

  it("persists the rule scoped to the caller's facility", async () => {
    const { remapCOGCategory } = await import("@/lib/actions/cog-category-mapping")
    await remapCOGCategory({ cogCategory: "Joints", contractCategory: "Ortho" })

    expect(upsertConfirmedCategoryMapping).toHaveBeenCalledTimes(1)
    expect(upsertConfirmedCategoryMapping.mock.calls[0]?.[1]).toEqual({
      facilityId: "f1",
      from: "Joints",
      to: "Ortho",
    })
  })

  it("unmapping deletes only the caller's facility rule", async () => {
    const { remapCOGCategory } = await import("@/lib/actions/cog-category-mapping")
    await remapCOGCategory({ cogCategory: "Joints", contractCategory: null })

    const deletes = find("categoryMapping", "deleteMany")
    expect(deletes).toHaveLength(1)
    expect(deletes[0]?.arg).toEqual({
      where: { facilityId: "f1", cogCategory: { equals: "Joints", mode: "insensitive" } },
    })
  })
})
