import { describe, it, expect, vi, beforeEach } from "vitest"

const termFindMany = vi.fn()
const termFindFirst = vi.fn()
const termCreate = vi.fn()
const pricingFindMany = vi.fn()
const pricingCount = vi.fn()
const contractFindUnique = vi.fn()
const termProductDeleteMany = vi.fn()
const termProductCreateMany = vi.fn()
const termUpdate = vi.fn()
const transaction = vi.fn()
const auditFindFirst = vi.fn()

vi.mock("@/lib/db", () => ({
  prisma: {
    contract: {
      findUnique: contractFindUnique,
    },
    contractTerm: {
      findMany: termFindMany,
      findFirst: termFindFirst,
      create: termCreate,
      update: termUpdate,
    },
    contractPricing: {
      findMany: pricingFindMany,
      count: pricingCount,
    },
    contractTermProduct: {
      deleteMany: termProductDeleteMany,
      createMany: termProductCreateMany,
    },
    auditLog: { findFirst: auditFindFirst },
    $transaction: transaction,
  },
}))

beforeEach(() => {
  vi.clearAllMocks()
  auditFindFirst.mockResolvedValue(null)
  termFindMany.mockResolvedValue([])
  transaction.mockImplementation(async (fn: (tx: unknown) => Promise<unknown>) => {
    const tx = {
      $executeRaw: async () => 0,
      contractTermProduct: {
        deleteMany: termProductDeleteMany,
        createMany: termProductCreateMany,
      },
      contractTerm: { update: termUpdate },
    }
    return fn(tx)
  })
})

describe("populateCarveOutTermsForContract", () => {
  it("returns zeros when the contract has no carve_out terms", async () => {
    termFindMany.mockResolvedValueOnce([])
    const { populateCarveOutTermsForContract } = await import(
      "../populate-carveout-terms"
    )
    const r = await populateCarveOutTermsForContract("c1")
    expect(r).toEqual({ termsFound: 0, productsLinked: 0, carveOutSkuCount: 0 })
    expect(pricingFindMany).not.toHaveBeenCalled()
    expect(transaction).not.toHaveBeenCalled()
  })

  it("returns termsFound but skips writes when no carve-out SKUs exist", async () => {
    termFindMany.mockResolvedValueOnce([{ id: "t1" }])
    pricingFindMany.mockResolvedValueOnce([])
    const { populateCarveOutTermsForContract } = await import(
      "../populate-carveout-terms"
    )
    const r = await populateCarveOutTermsForContract("c1")
    expect(r).toEqual({ termsFound: 1, productsLinked: 0, carveOutSkuCount: 0 })
    expect(transaction).not.toHaveBeenCalled()
    expect(termUpdate).not.toHaveBeenCalled()
  })

  it("rebuilds ContractTermProduct rows for each carve_out term", async () => {
    termFindMany.mockResolvedValueOnce([{ id: "t1" }, { id: "t2" }])
    pricingFindMany.mockResolvedValueOnce([
      { vendorItemNo: "SKU-1", description: "Plate", unitPrice: 100 },
      { vendorItemNo: "SKU-2", description: "Screw", unitPrice: 50 },
    ])
    termProductCreateMany.mockResolvedValue({ count: 2 })

    const { populateCarveOutTermsForContract } = await import(
      "../populate-carveout-terms"
    )
    const r = await populateCarveOutTermsForContract("c1")

    expect(r).toEqual({
      termsFound: 2,
      productsLinked: 4,
      carveOutSkuCount: 2,
    })
    expect(termProductDeleteMany).toHaveBeenCalledTimes(2)
    expect(termProductDeleteMany).toHaveBeenCalledWith({
      where: { termId: "t1" },
    })
    expect(termProductDeleteMany).toHaveBeenCalledWith({
      where: { termId: "t2" },
    })
    expect(termProductCreateMany).toHaveBeenCalledWith({
      data: [
        {
          termId: "t1",
          vendorItemNo: "SKU-1",
          productDescription: "Plate",
          contractPrice: 100,
        },
        {
          termId: "t1",
          vendorItemNo: "SKU-2",
          productDescription: "Screw",
          contractPrice: 50,
        },
      ],
    })
    expect(termUpdate).toHaveBeenCalledTimes(2)
    expect(termUpdate).toHaveBeenCalledWith({
      where: { id: "t1" },
      data: { appliesTo: "specific_items" },
    })
    expect(termUpdate).toHaveBeenCalledWith({
      where: { id: "t2" },
      data: { appliesTo: "specific_items" },
    })
  })

  it("only queries pricing rows where carveOutPercent > 0", async () => {
    termFindMany.mockResolvedValueOnce([{ id: "t1" }])
    pricingFindMany.mockResolvedValueOnce([])
    const { populateCarveOutTermsForContract } = await import(
      "../populate-carveout-terms"
    )
    await populateCarveOutTermsForContract("c1")
    expect(pricingFindMany).toHaveBeenCalledWith({
      where: {
        contractId: "c1",
        carveOutPercent: { not: null, gt: 0 },
      },
      select: { vendorItemNo: true, description: true, unitPrice: true },
    })
  })

  it("batches large SKU lists at 1000 per createMany call", async () => {
    termFindMany.mockResolvedValueOnce([{ id: "t1" }])
    const big = Array.from({ length: 2500 }, (_, i) => ({
      vendorItemNo: `SKU-${i}`,
      description: null,
      unitPrice: 1,
    }))
    pricingFindMany.mockResolvedValueOnce(big)
    termProductCreateMany.mockResolvedValueOnce({ count: 1000 })
    termProductCreateMany.mockResolvedValueOnce({ count: 1000 })
    termProductCreateMany.mockResolvedValueOnce({ count: 500 })

    const { populateCarveOutTermsForContract } = await import(
      "../populate-carveout-terms"
    )
    const r = await populateCarveOutTermsForContract("c1")
    expect(termProductCreateMany).toHaveBeenCalledTimes(3)
    expect(r.productsLinked).toBe(2500)
  })
})

describe("ensureCarveOutTermFromPricing", () => {
  it("does not recreate a carve-out term someone deleted, and says when", async () => {
    const deletedAt = new Date("2026-12-03T16:20:00Z")
    pricingCount.mockResolvedValueOnce(12)
    termFindFirst.mockResolvedValueOnce(null)
    auditFindFirst.mockResolvedValueOnce({ createdAt: deletedAt })

    const { ensureCarveOutTermFromPricing } = await import(
      "../populate-carveout-terms"
    )
    const r = await ensureCarveOutTermFromPricing("c1")

    expect(r).toEqual({
      created: false,
      termId: null,
      carveOutSkuCount: 12,
      carveOutTermDeletedAt: deletedAt,
    })
    expect(termCreate).not.toHaveBeenCalled()
    expect(auditFindFirst).toHaveBeenCalledWith({
      where: {
        action: "contract_term.deleted",
        entityType: "contractTerm",
        AND: [
          { metadata: { path: ["contractId"], equals: "c1" } },
          { metadata: { path: ["before", "termType"], equals: "carve_out" } },
        ],
      },
      orderBy: { createdAt: "desc" },
      select: { createdAt: true },
    })
  })

  it("still auto-creates when no carve-out term of the contract was ever deleted", async () => {
    pricingCount.mockResolvedValueOnce(3)
    termFindFirst.mockResolvedValueOnce(null)
    auditFindFirst.mockResolvedValueOnce(null)
    contractFindUnique.mockResolvedValueOnce(null)
    termCreate.mockResolvedValueOnce({ id: "new-term" })

    const { ensureCarveOutTermFromPricing } = await import(
      "../populate-carveout-terms"
    )
    const r = await ensureCarveOutTermFromPricing("c1")
    expect(r).toEqual({ created: true, termId: "new-term", carveOutSkuCount: 3 })
    expect(r).not.toHaveProperty("carveOutTermDeletedAt")
  })

  it("an existing carve-out term wins over an older deletion: nothing to recreate", async () => {
    pricingCount.mockResolvedValueOnce(3)
    termFindFirst.mockResolvedValueOnce({ id: "t-live" })
    const { ensureCarveOutTermFromPricing } = await import(
      "../populate-carveout-terms"
    )
    const r = await ensureCarveOutTermFromPricing("c1")
    expect(r).toEqual({ created: false, termId: "t-live", carveOutSkuCount: 3 })
    expect(auditFindFirst).not.toHaveBeenCalled()
  })

  it("auto-creates exactly one carve_out term when pricing has carveOutPercent>0 and none exists", async () => {
    pricingCount.mockResolvedValueOnce(50)
    termFindFirst.mockResolvedValueOnce(null)
    contractFindUnique.mockResolvedValueOnce({
      effectiveDate: new Date(Date.UTC(2025, 0, 1)),
      expirationDate: new Date(Date.UTC(2026, 11, 31)),
    })
    termCreate.mockResolvedValueOnce({ id: "new-term" })

    const { ensureCarveOutTermFromPricing } = await import(
      "../populate-carveout-terms"
    )
    const r = await ensureCarveOutTermFromPricing("c1")

    expect(r).toEqual({
      created: true,
      termId: "new-term",
      carveOutSkuCount: 50,
    })
    expect(termCreate).toHaveBeenCalledTimes(1)
    const arg = termCreate.mock.calls[0][0]
    expect(arg.data).toMatchObject({
      contractId: "c1",
      termType: "carve_out",
      appliesTo: "specific_items",
      termName: "Carve-Out (from pricing file)",
    })
    expect(arg.data.effectiveStart).toEqual(new Date(Date.UTC(2025, 0, 1)))
    expect(arg.data.effectiveEnd).toEqual(new Date(Date.UTC(2026, 11, 31)))
  })

  it("creates NO term for a pure spend-rebate file (no carveOutPercent rows)", async () => {
    pricingCount.mockResolvedValueOnce(0)

    const { ensureCarveOutTermFromPricing } = await import(
      "../populate-carveout-terms"
    )
    const r = await ensureCarveOutTermFromPricing("c1")

    expect(r).toEqual({
      created: false,
      termId: null,
      carveOutSkuCount: 0,
    })
    expect(termFindFirst).not.toHaveBeenCalled()
    expect(termCreate).not.toHaveBeenCalled()
  })

  it("is idempotent: does not create a second term when one already exists", async () => {
    pricingCount.mockResolvedValueOnce(50)
    termFindFirst.mockResolvedValueOnce({ id: "existing-term" })

    const { ensureCarveOutTermFromPricing } = await import(
      "../populate-carveout-terms"
    )
    const r = await ensureCarveOutTermFromPricing("c1")

    expect(r).toEqual({
      created: false,
      termId: "existing-term",
      carveOutSkuCount: 50,
    })
    expect(termCreate).not.toHaveBeenCalled()
  })

  it("auto-creates even when every priced row carries one identical rate", async () => {
    pricingCount.mockResolvedValueOnce(4210)
    termFindFirst.mockResolvedValueOnce(null)
    contractFindUnique.mockResolvedValueOnce(null)
    termCreate.mockResolvedValueOnce({ id: "new-term" })

    const { ensureCarveOutTermFromPricing } = await import(
      "../populate-carveout-terms"
    )
    const r = await ensureCarveOutTermFromPricing("c1")

    expect(r).toEqual({ created: true, termId: "new-term", carveOutSkuCount: 4210 })
    expect(termCreate).toHaveBeenCalledTimes(1)
  })

  it("counts only rows with a carve-out rate above zero", async () => {
    pricingCount.mockResolvedValueOnce(0)
    const { ensureCarveOutTermFromPricing } = await import(
      "../populate-carveout-terms"
    )
    await ensureCarveOutTermFromPricing("c1")
    expect(pricingCount).toHaveBeenCalledWith({
      where: { contractId: "c1", carveOutPercent: { not: null, gt: 0 } },
    })
  })

  it("falls back to evergreen sentinels when the contract has no dates", async () => {
    pricingCount.mockResolvedValueOnce(1)
    termFindFirst.mockResolvedValueOnce(null)
    contractFindUnique.mockResolvedValueOnce(null)
    termCreate.mockResolvedValueOnce({ id: "new-term" })

    const { ensureCarveOutTermFromPricing } = await import(
      "../populate-carveout-terms"
    )
    await ensureCarveOutTermFromPricing("c1")

    const arg = termCreate.mock.calls[0][0]
    expect(arg.data.effectiveStart).toEqual(new Date(Date.UTC(1970, 0, 1)))
    expect(arg.data.effectiveEnd).toEqual(new Date(Date.UTC(9999, 11, 31)))
  })
})
