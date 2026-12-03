import { describe, it, expect, vi, beforeEach } from "vitest"

const termFindMany = vi.fn()
const termFindFirst = vi.fn()
const termCreate = vi.fn()
const pricingFindMany = vi.fn()
const pricingCount = vi.fn()
const pricingGroupBy = vi.fn()
const contractFindUnique = vi.fn()
const termProductDeleteMany = vi.fn()
const termProductCreateMany = vi.fn()
const termUpdate = vi.fn()
const transaction = vi.fn()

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
      groupBy: pricingGroupBy,
    },
    contractTermProduct: {
      deleteMany: termProductDeleteMany,
      createMany: termProductCreateMany,
    },
    $transaction: transaction,
  },
}))

const group = (rate: number | null, count: number) => ({
  carveOutPercent: rate,
  _count: { _all: count },
})

beforeEach(() => {
  vi.clearAllMocks()
  pricingGroupBy.mockResolvedValue([group(0.08, 30), group(0.12, 20), group(null, 400)])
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
      needsConfirmation: null,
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
      needsConfirmation: null,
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
      needsConfirmation: null,
    })
    expect(pricingGroupBy).not.toHaveBeenCalled()
    expect(termCreate).not.toHaveBeenCalled()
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

describe("ensureCarveOutTermFromPricing confirmation", () => {
  it("does not create a term when every priced row carries one identical rate", async () => {
    pricingCount.mockResolvedValueOnce(4210)
    termFindFirst.mockResolvedValueOnce(null)
    pricingGroupBy.mockResolvedValueOnce([group(0.1, 4210)])

    const { ensureCarveOutTermFromPricing } = await import(
      "../populate-carveout-terms"
    )
    const r = await ensureCarveOutTermFromPricing("c1")

    expect(r).toEqual({
      created: false,
      termId: null,
      carveOutSkuCount: 4210,
      needsConfirmation: {
        reasons: ["uniform_rate"],
        rate: 0.1,
        carveOutSkuCount: 4210,
        pricedSkuCount: 4210,
        matchingTier: null,
      },
    })
    expect(termCreate).not.toHaveBeenCalled()
  })

  it("does not create a term when the single rate equals a tier rate on another term", async () => {
    pricingCount.mockResolvedValueOnce(4210)
    termFindFirst.mockResolvedValueOnce(null)
    pricingGroupBy.mockResolvedValueOnce([group(0.1, 4210)])
    termFindMany.mockResolvedValueOnce([
      {
        termName: "Merit Rebate",
        tiers: [
          { tierNumber: 1, rebateType: "percent_of_spend", rebateValue: 0.1 },
          { tierNumber: 2, rebateType: "percent_of_spend", rebateValue: 0.12 },
        ],
      },
    ])

    const { ensureCarveOutTermFromPricing } = await import(
      "../populate-carveout-terms"
    )
    const r = await ensureCarveOutTermFromPricing("c1")

    expect(r.created).toBe(false)
    expect(r.needsConfirmation).toEqual({
      reasons: ["uniform_rate", "matches_tier_rate"],
      rate: 0.1,
      carveOutSkuCount: 4210,
      pricedSkuCount: 4210,
      matchingTier: { termName: "Merit Rebate", tierNumber: 1 },
    })
    expect(termFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { contractId: "c1", termType: { not: "carve_out" } },
      }),
    )
    expect(termCreate).not.toHaveBeenCalled()
  })

  it("creates the term once the user has confirmed", async () => {
    pricingCount.mockResolvedValueOnce(4210)
    termFindFirst.mockResolvedValueOnce(null)
    pricingGroupBy.mockResolvedValueOnce([group(0.1, 4210)])
    contractFindUnique.mockResolvedValueOnce(null)
    termCreate.mockResolvedValueOnce({ id: "new-term" })

    const { ensureCarveOutTermFromPricing } = await import(
      "../populate-carveout-terms"
    )
    const r = await ensureCarveOutTermFromPricing("c1", { confirmed: true })

    expect(r).toMatchObject({ created: true, termId: "new-term", needsConfirmation: null })
    expect(pricingGroupBy).not.toHaveBeenCalled()
  })
})

describe("assessCarveOutFromPricing", () => {
  it("passes a real carve-out: some rows carved, at rates no tier uses", async () => {
    const { assessCarveOutFromPricing } = await import("../populate-carveout-terms")
    expect(
      assessCarveOutFromPricing(
        [
          { rate: 0.08, count: 30 },
          { rate: null, count: 400 },
        ],
        [{ termName: "Spend", tierNumber: 1, rate: 0.03 }],
      ),
    ).toBeNull()
    expect(
      assessCarveOutFromPricing(
        [
          { rate: 0.08, count: 30 },
          { rate: 0.12, count: 20 },
        ],
        [{ termName: "Spend", tierNumber: 1, rate: 0.08 }],
      ),
    ).toBeNull()
  })

  it("asks when a partly carved list carries one rate that a tier also pays", async () => {
    const { assessCarveOutFromPricing } = await import("../populate-carveout-terms")
    expect(
      assessCarveOutFromPricing(
        [
          { rate: 0.1, count: 30 },
          { rate: null, count: 400 },
          { rate: 0, count: 5 },
        ],
        [{ termName: "Merit Rebate", tierNumber: 1, rate: 0.1 }],
      ),
    ).toEqual({
      reasons: ["matches_tier_rate"],
      rate: 0.1,
      carveOutSkuCount: 30,
      pricedSkuCount: 435,
      matchingTier: { termName: "Merit Rebate", tierNumber: 1 },
    })
  })

  it("has nothing to ask when no row carries a rate", async () => {
    const { assessCarveOutFromPricing } = await import("../populate-carveout-terms")
    expect(assessCarveOutFromPricing([{ rate: null, count: 10 }], [])).toBeNull()
  })
})
