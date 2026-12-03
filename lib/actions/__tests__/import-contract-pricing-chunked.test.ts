import { describe, it, expect, vi, beforeEach } from "vitest"

const contractFindUniqueOrThrow = vi.fn(async (_a?: unknown) => ({
  id: "c1",
  vendorId: "v1",
  additionalVendorIds: [] as string[],
}))
const createManyMock = vi.fn(async (args: { data: unknown[] }) => ({
  count: args.data.length,
}))
const deleteManyMock = vi.fn(async (_a?: unknown) => ({ count: 0 }))
let storedRows: { id: string; vendorItemNo: string }[] = []

const ensureCarveOutMock = vi.fn(async (_id?: string) => ({ created: false }))
const populateCarveOutMock = vi.fn(async (_id?: string) => ({
  termsFound: 0,
  productsLinked: 0,
  carveOutSkuCount: 0,
}))
const recomputeMatchMock = vi.fn(async (..._a: unknown[]) => undefined)
const recomputeAfterCogMock = vi.fn(async (..._a: unknown[]) => ({
  recomputedContractIds: ["c1"],
  failures: [],
}))

vi.mock("@/lib/db", () => ({
  prisma: {
    contract: {
      findUniqueOrThrow: (a: unknown) => contractFindUniqueOrThrow(a),
    },
    $transaction: async (cb: (tx: unknown) => Promise<unknown>) =>
      cb({
        $executeRaw: async () => 0,
        contractPricing: {
          findMany: async () => storedRows,
          deleteMany: (a: unknown) => deleteManyMock(a),
          createMany: (a: { data: unknown[] }) => createManyMock(a),
        },
      }),
  },
}))

vi.mock("@/lib/actions/auth", () => ({
  requireFacility: async () => ({ facility: { id: "fac-1" }, user: { id: "u1" } }),
  requireVendor: async () => ({ vendor: { id: "v1" } }),
}))

vi.mock("@/lib/actions/contracts-auth", () => ({
  contractOwnershipWhere: (id: string) => ({ id }),
}))

vi.mock("@/lib/categories/resolve", () => ({
  resolveCategoryNamesBulk: async () => new Map<string, string>(),
  isPlaceholderCategory: (s: string) =>
    !s?.trim() || /^[\d.,\s/+\-–—]+$/.test(s.trim()),
  removeInverseCategoryMapping: async () => undefined,
}))

vi.mock("@/lib/categories/apply-category-remap", () => ({
  applyCategoryRemap: (raw: string | undefined | null) => raw ?? undefined,
}))

vi.mock("@/lib/contracts/populate-carveout-terms", () => ({
  ensureCarveOutTermFromPricing: (id: string) => ensureCarveOutMock(id),
  populateCarveOutTermsForContract: (id: string) => populateCarveOutMock(id),
}))

vi.mock("@/lib/cog/recompute", () => ({
  recomputeMatchStatusesForVendor: (...a: unknown[]) => recomputeMatchMock(...a),
}))

vi.mock("@/lib/contracts/recompute/after-cog-change", () => ({
  recomputeAccrualsAfterCogChange: (...a: unknown[]) => recomputeAfterCogMock(...a),
  accrualRecomputeWarnings: () => [],
}))

const item = (sku: string) => ({ vendorItemNo: sku, unitPrice: 10 })

beforeEach(() => {
  vi.clearAllMocks()
  storedRows = []
})

describe("importContractPricing — mode (feature 5)", () => {
  it("default (replace) deletes prior rows before inserting", async () => {
    const { importContractPricing } = await import("@/lib/actions/pricing-files")
    await importContractPricing({ contractId: "c1", items: [item("A")] })
    expect(deleteManyMock).toHaveBeenCalledTimes(1)
    expect(deleteManyMock).toHaveBeenCalledWith({ where: { contractId: "c1" } })
    expect(createManyMock).toHaveBeenCalledTimes(1)
  })

  it("mode 'replace' explicitly performs the deleteMany", async () => {
    const { importContractPricing } = await import("@/lib/actions/pricing-files")
    await importContractPricing({
      contractId: "c1",
      items: [item("A")],
      mode: "replace",
    })
    expect(deleteManyMock).toHaveBeenCalledTimes(1)
  })

  it("mode 'append' never wipes the contract, only the chunk's own SKUs, then inserts", async () => {
    const { importContractPricing } = await import("@/lib/actions/pricing-files")
    storedRows = [
      { id: "r-b", vendorItemNo: "B" },
      { id: "r-z", vendorItemNo: "Z" },
    ]
    await importContractPricing({
      contractId: "c1",
      items: [item("B")],
      mode: "append",
    })
    expect(deleteManyMock).toHaveBeenCalledTimes(1)
    expect(deleteManyMock).toHaveBeenCalledWith({
      where: { contractId: "c1", id: { in: ["r-b"] } },
    })
    expect(createManyMock).toHaveBeenCalledTimes(1)
  })

  it("a SKU repeated in a later chunk replaces the earlier row instead of colliding on the unique key", async () => {
    const { importContractPricing } = await import("@/lib/actions/pricing-files")
    await importContractPricing({ contractId: "c1", items: [item("A"), item("B")], mode: "replace", skipPostProcessing: true })
    storedRows = [
      { id: "r-a", vendorItemNo: "A" },
      { id: "r-b", vendorItemNo: "B" },
    ]
    await importContractPricing({ contractId: "c1", items: [item("b"), item("C")], mode: "append", skipPostProcessing: true })
    expect(deleteManyMock).toHaveBeenLastCalledWith({
      where: { contractId: "c1", id: { in: ["r-b"] } },
    })
  })

  it("merges on the normalized SKU, so spacing and case do not create a second row", async () => {
    const { importContractPricing } = await import("@/lib/actions/pricing-files")
    storedRows = [
      { id: "r-zz", vendorItemNo: "ZZ 77" },
      { id: "r-other", vendorItemNo: "ZZ-77" },
    ]
    await importContractPricing({
      contractId: "c1",
      items: [item("zz77"), item("ZZ77 ")],
      mode: "append",
      skipPostProcessing: true,
    })
    expect(deleteManyMock).toHaveBeenCalledWith({
      where: { contractId: "c1", id: { in: ["r-zz"] } },
    })
    expect(createManyMock.mock.calls[0]?.[0].data).toHaveLength(1)
  })
})

describe("importContractPricing — skipPostProcessing (feature 5)", () => {
  it("does NOT run any post-processing when skipPostProcessing is true", async () => {
    const { importContractPricing } = await import("@/lib/actions/pricing-files")
    const res = await importContractPricing({
      contractId: "c1",
      items: [item("A")],
      mode: "append",
      skipPostProcessing: true,
    })
    expect(ensureCarveOutMock).not.toHaveBeenCalled()
    expect(populateCarveOutMock).not.toHaveBeenCalled()
    expect(recomputeMatchMock).not.toHaveBeenCalled()
    expect(recomputeAfterCogMock).not.toHaveBeenCalled()
    expect(res).toMatchObject({ imported: 1, carveOutLinked: 0, carveOutTermCreated: false })
  })

  it("runs the full post-processing on the final chunk (skipPostProcessing false)", async () => {
    const { importContractPricing } = await import("@/lib/actions/pricing-files")
    await importContractPricing({
      contractId: "c1",
      items: [item("A")],
      mode: "append",
      skipPostProcessing: false,
    })
    expect(ensureCarveOutMock).toHaveBeenCalledTimes(1)
    expect(populateCarveOutMock).toHaveBeenCalledTimes(1)
    expect(recomputeMatchMock).toHaveBeenCalledTimes(1)
    expect(recomputeAfterCogMock).toHaveBeenCalledTimes(1)
    expect(recomputeAfterCogMock).toHaveBeenCalledWith("fac-1", ["v1"], {
      includeContractIds: ["c1"],
    })
    expect(recomputeMatchMock.mock.invocationCallOrder[0]).toBeLessThan(
      recomputeAfterCogMock.mock.invocationCallOrder[0],
    )
  })

  it("default call (no skip) runs post-processing — backward compatible", async () => {
    const { importContractPricing } = await import("@/lib/actions/pricing-files")
    await importContractPricing({ contractId: "c1", items: [item("A")] })
    expect(recomputeAfterCogMock).toHaveBeenCalledTimes(1)
  })
})

describe("importContractPricing — chunked sequence end-to-end (feature 5)", () => {
  it("first=replace+skip, middle=append+skip, last=append+run", async () => {
    const { importContractPricing } = await import("@/lib/actions/pricing-files")

    await importContractPricing({
      contractId: "c1",
      items: [item("A")],
      mode: "replace",
      skipPostProcessing: true,
    })
    await importContractPricing({
      contractId: "c1",
      items: [item("B")],
      mode: "append",
      skipPostProcessing: true,
    })
    await importContractPricing({
      contractId: "c1",
      items: [item("C")],
      mode: "append",
      skipPostProcessing: false,
    })

    expect(deleteManyMock).toHaveBeenNthCalledWith(1, { where: { contractId: "c1" } })
    expect(deleteManyMock).toHaveBeenCalledTimes(1)
    expect(createManyMock).toHaveBeenCalledTimes(3)
    expect(recomputeAfterCogMock).toHaveBeenCalledTimes(1)
    expect(ensureCarveOutMock).toHaveBeenCalledTimes(1)
  })
})
