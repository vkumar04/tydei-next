import { describe, it, expect, vi, beforeEach } from "vitest"

const contractCreates: Array<Record<string, unknown>> = []

const vendorRematch = vi.hoisted(() =>
  vi.fn<
    (
      vendorIds: Iterable<string>,
      context: { action: string; contractId?: string },
    ) => Promise<{ step: string; reason: string }[]>
  >(),
)
const facilityCategories = vi.hoisted(() => ({ names: [] as string[] }))

vi.mock("@/lib/db", () => ({
  prisma: {
    contract: {
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        contractCreates.push(data)
        return { id: `c-${contractCreates.length}`, name: String(data.name) }
      }),
    },
    vendor: { update: vi.fn(async () => ({})) },
    categoryMapping: { findMany: vi.fn(async () => []) },
    productCategory: {
      findMany: vi.fn(async () =>
        facilityCategories.names.map((name, i) => ({ id: `cat-${i}`, name, facilityId: "fac-test" })),
      ),
    },
  },
}))

vi.mock("@/lib/cog/vendor-cog-recompute", () => ({ rematchVendorCogForVendors: vendorRematch }))

const post = vi.hoisted(() => ({
  order: [] as string[],
  facilityRematch: vi.fn<(db: unknown, input: { vendorId: string; facilityId: string }) => Promise<unknown>>(),
  accruals: vi.fn<
    (
      facilityIds: readonly string[],
      vendorIds: Iterable<string>,
      options: { includeContractIds?: readonly string[] },
    ) => Promise<{ failures: { step: string; reason: string; contractId?: string }[] }>
  >(),
  caseSupply: vi.fn<(db: unknown, facilityId: string) => Promise<void>>(),
  invalidateFacilities: vi.fn<(ids: Iterable<string>) => Promise<void>>(),
  invalidateContract: vi.fn<(id: string) => Promise<void>>(),
  invalidateVendor: vi.fn<(id: string) => Promise<void>>(),
}))

vi.mock("@/lib/cog/recompute", () => ({ recomputeMatchStatusesForVendor: post.facilityRematch }))
vi.mock("@/lib/contracts/recompute/after-cog-change", () => ({
  recomputeAccrualsAfterCogChange: post.accruals,
  accrualRecomputeWarnings: (report: { failures: { step: string; reason: string; contractId?: string }[] }) =>
    report.failures.map((f) => ({ step: f.contractId ? `${f.step} (${f.contractId})` : f.step, reason: f.reason })),
}))
vi.mock("@/lib/case-costing/recompute-supply", () => ({
  recomputeCaseSupplyContractStatus: post.caseSupply,
}))
vi.mock("@/lib/actions/analytics/_cache", () => ({
  invalidateFacilitiesAnalytics: post.invalidateFacilities,
  invalidateContractAnalytics: post.invalidateContract,
  invalidateVendorAnalytics: post.invalidateVendor,
}))

vi.mock("@/lib/actions/auth", () => ({
  requireFacility: vi.fn(async () => ({
    facility: { id: "fac-test" },
    user: { id: "user-test" },
  })),
}))

vi.mock("@/lib/audit", () => ({ logAudit: vi.fn(async () => {}) }))

vi.mock("@/lib/vendors/resolve", () => ({
  resolveVendorId: vi.fn(async (name: string | null) => {
    if (!name) return "v-unknown"
    return `v-${name.replace(/\s+/g, "-").toLowerCase()}`
  }),
}))

vi.mock("next/cache", () => import("@/tests/setup/next-cache-mock"))

import { ingestExtractedContracts } from "@/lib/actions/imports/contract-import"
import type { RichContractExtractData } from "@/lib/ai/schemas"
import type { ImportableContractExtract } from "@/lib/ai/contract-extract-mapper"

const validExtracted: RichContractExtractData = {
  contractName: "Arthrex 2026 Master Agreement",
  vendorName: "Arthrex",
  vendorDivision: "Orthopedics",
  contractId: "CTR-2026-ART",
  contractType: "usage",
  effectiveDate: "2026-01-01",
  expirationDate: "2028-12-31",
  rebatePayPeriod: "quarterly",
  isGroupedContract: false,
  facilities: [{ name: "Lighthouse Surgical", city: null, state: null }],
  specialConditions: ["Price protection for 24 months"],
  terms: [
    {
      termName: "Tiered Spend Rebate",
      termType: "spend_rebate",
      effectiveFrom: "2026-01-01",
      effectiveTo: "2028-12-31",
      performancePeriod: "annual",
      tiers: [
        {
          tierNumber: 1,
          spendMin: 0,
          spendMax: 500000,
          rebateType: "percent_of_spend",
          rebateValue: 2,
        },
        {
          tierNumber: 2,
          spendMin: 500000,
          spendMax: null,
          rebateType: "percent_of_spend",
          rebateValue: 4,
        },
      ],
    },
  ],
  tieInDetails: {
    capitalEquipmentValue: 250000,
  },
} as RichContractExtractData

beforeEach(() => {
  vi.clearAllMocks()
  contractCreates.length = 0
  facilityCategories.names = []
  post.order.length = 0
  vendorRematch.mockImplementation(async () => {
    post.order.push("vendor-cog")
    return []
  })
  post.facilityRematch.mockImplementation(async (_db, input) => {
    post.order.push(`facility-cog:${input.vendorId}@${contractCreates.length}`)
    return {}
  })
  post.accruals.mockImplementation(async () => {
    post.order.push("accruals")
    return { failures: [] }
  })
  post.caseSupply.mockResolvedValue(undefined)
})

describe("ingestExtractedContracts — happy path", () => {
  it("creates a Contract + nested terms + tiers from a single extraction", async () => {
    const result = await ingestExtractedContracts([
      { extracted: validExtracted, sourceFilename: "arthrex-2026.pdf" },
    ])

    expect(result.created).toBe(1)
    expect(result.failed).toBe(0)
    expect(result.results[0]).toMatchObject({
      ok: true,
      name: "Arthrex 2026 Master Agreement",
    })

    const c = contractCreates[0]
    expect(c.name).toBe("Arthrex 2026 Master Agreement")
    expect(c.contractNumber).toBe("CTR-2026-ART")
    expect(c.vendorId).toBe("v-arthrex")
    expect(c.facilityId).toBe("fac-test")
    expect(c.contractType).toBe("usage")
    expect(c.status).toBe("active")
    expect(Number(c.totalValue)).toBe(250000)
    expect(c.isMultiFacility).toBe(false)

    const terms = (c.terms as { create: Array<Record<string, unknown>> })
      .create
    expect(terms).toHaveLength(1)
    expect(terms[0].termType).toBe("spend_rebate")
    const tiers = (terms[0].tiers as { create: Array<Record<string, unknown>> })
      .create
    expect(tiers).toHaveLength(2)
    expect(tiers[0].tierNumber).toBe(1)
    expect(Number(tiers[0].rebateValue)).toBe(0.02)
    expect(Number(tiers[1].rebateValue)).toBe(0.04)
  })

  it("derives display name from sourceFilename when contractName is missing", async () => {
    const extracted = { ...validExtracted, contractName: "" }
    const result = await ingestExtractedContracts([
      { extracted, sourceFilename: "stryker_knee_agmt_2026.pdf" },
    ])

    expect(result.results[0]).toMatchObject({ ok: true })
    expect(contractCreates[0].name).toBe("stryker knee agmt 2026")
  })

  it("falls back to 'Untitled Contract' when both contractName and filename are missing", async () => {
    const extracted = { ...validExtracted, contractName: "" }
    const result = await ingestExtractedContracts([{ extracted }])

    expect(result.results[0]).toMatchObject({ ok: true })
    expect(contractCreates[0].name).toBe("Untitled Contract")
  })

  it("creates contract without terms when extracted.terms is empty", async () => {
    const extracted = { ...validExtracted, terms: [] }
    await ingestExtractedContracts([{ extracted }])

    const c = contractCreates[0]
    expect(c.terms).toBeUndefined()
  })

  it("defaults unknown contractType to 'usage'", async () => {
    const extracted = {
      ...validExtracted,
      contractType: "exotic-type" as unknown,
    } as RichContractExtractData
    await ingestExtractedContracts([{ extracted }])
    expect(contractCreates[0].contractType).toBe("usage")
  })

  it("sets isMultiFacility=true when >1 facility listed", async () => {
    const extracted: RichContractExtractData = {
      ...validExtracted,
      facilities: [
        { name: "Lighthouse", city: null, state: null },
        { name: "Harborview", city: null, state: null },
        { name: "Summit", city: null, state: null },
      ],
    }
    await ingestExtractedContracts([{ extracted }])
    expect(contractCreates[0].isMultiFacility).toBe(true)
  })

  it("defaults totalValue to 0 when tieInDetails is absent", async () => {
    const extracted: RichContractExtractData = {
      ...validExtracted,
      tieInDetails: null,
    }
    await ingestExtractedContracts([{ extracted }])
    expect(Number(contractCreates[0].totalValue)).toBe(0)
  })

  it("stores specialConditions joined as description", async () => {
    const extracted = {
      ...validExtracted,
      specialConditions: ["Price protection", "Net 60 terms", "MFN clause"],
    }
    await ingestExtractedContracts([{ extracted }])
    expect(contractCreates[0].description).toBe(
      "Price protection · Net 60 terms · MFN clause",
    )
  })

  it("sets description null when specialConditions is empty", async () => {
    const extracted = { ...validExtracted, specialConditions: [] }
    await ingestExtractedContracts([{ extracted }])
    expect(contractCreates[0].description).toBeNull()
  })
})

describe("ingestExtractedContracts — failure handling", () => {
  it("captures per-item errors without failing the batch", async () => {
    const { prisma } = await import("@/lib/db")
    const createMock = prisma.contract.create as ReturnType<typeof vi.fn>
    createMock.mockImplementationOnce(async () => {
      throw new Error("Duplicate key violation")
    })

    const result = await ingestExtractedContracts([
      { extracted: validExtracted, sourceFilename: "dup.pdf" },
      { extracted: validExtracted, sourceFilename: "second.pdf" },
    ])

    expect(result.created).toBe(1)
    expect(result.failed).toBe(1)
    expect(result.results[0]).toMatchObject({
      ok: false,
      error: expect.stringContaining("Duplicate key"),
    })
    expect(result.results[1]).toMatchObject({ ok: true })
  })

  it("truncates long error messages to 4000 chars", async () => {
    const { prisma } = await import("@/lib/db")
    const createMock = prisma.contract.create as ReturnType<typeof vi.fn>
    createMock.mockImplementationOnce(async () => {
      throw new Error("x".repeat(10000))
    })

    const result = await ingestExtractedContracts([
      { extracted: validExtracted },
    ])

    const err = result.results[0] as { ok: false; error: string }
    expect(err.ok).toBe(false)
    expect(err.error.length).toBeLessThanOrEqual(4000)
  })
})

describe("ingestExtractedContracts — empty input", () => {
  it("returns zero counts for empty items array", async () => {
    const result = await ingestExtractedContracts([])
    expect(result.created).toBe(0)
    expect(result.failed).toBe(0)
    expect(result.results).toEqual([])
  })
})

describe("ingestExtractedContracts — vendor COG re-match", () => {
  it("re-matches each created contract's vendor once, after every contract is written", async () => {
    let createdWhenCalled = -1
    vendorRematch.mockImplementation(async () => {
      createdWhenCalled = contractCreates.length
      return []
    })
    const result = await ingestExtractedContracts([
      { extracted: validExtracted },
      { extracted: { ...validExtracted, contractName: "Arthrex Second" } },
      { extracted: { ...validExtracted, contractName: "Stryker", vendorName: "Stryker" } },
    ])
    expect(result.created).toBe(3)
    expect(vendorRematch).toHaveBeenCalledOnce()
    const [vendorIds, context] = vendorRematch.mock.calls[0]!
    expect([...vendorIds].toSorted()).toEqual(["v-arthrex", "v-stryker"])
    expect(context).toEqual({ action: "ingestExtractedContracts" })
    expect(createdWhenCalled).toBe(3)
    expect(result.recomputeFailures).toEqual([])
  })

  it("returns a re-match failure instead of swallowing it", async () => {
    vendorRematch.mockResolvedValue([{ step: "vendor-cog-rematch (vendor v-arthrex)", reason: "timeout" }])
    const result = await ingestExtractedContracts([{ extracted: validExtracted }])
    expect(result.created).toBe(1)
    expect(result.recomputeFailures).toEqual([
      { step: "vendor-cog-rematch (vendor v-arthrex)", reason: "timeout" },
    ])
  })

  it("leaves out the vendor of a contract that failed to import", async () => {
    const scoped: ImportableContractExtract = {
      ...validExtracted,
      vendorName: "Medline",
      terms: [{ ...validExtracted.terms![0]!, appliesTo: "Cardiology" }],
    }
    const result = await ingestExtractedContracts([{ extracted: scoped }, { extracted: validExtracted }])
    expect(result.failed).toBe(1)
    expect([...vendorRematch.mock.calls[0]![0]]).toEqual(["v-arthrex"])
  })
})

describe("ingestExtractedContracts — category scope labels", () => {
  const scopedTo = (appliesTo: string): ImportableContractExtract => ({
    ...validExtracted,
    terms: [{ ...validExtracted.terms![0]!, appliesTo }],
  })
  const savedTerm = () =>
    (contractCreates[0]!.terms as { create: Array<{ appliesTo: string; categories?: string[] }> }).create[0]!

  it("resolves \"All Sports Medicine products\" to the Sports Medicine category", async () => {
    facilityCategories.names = ["Sports Medicine", "Trauma"]
    const result = await ingestExtractedContracts([{ extracted: scopedTo("All Sports Medicine products") }])
    expect(result.results[0]).toMatchObject({ ok: true })
    expect(savedTerm()).toMatchObject({ appliesTo: "specific_category", categories: ["Sports Medicine"] })
  })

  it("drops the vendor's own name from the label", async () => {
    facilityCategories.names = ["Sports Medicine"]
    await ingestExtractedContracts([{ extracted: scopedTo("All Arthrex Sports Medicine purchases") }])
    expect(savedTerm().categories).toEqual(["Sports Medicine"])
  })

  it("still fails the import when the stripped label matches no category", async () => {
    facilityCategories.names = ["Trauma"]
    const result = await ingestExtractedContracts([{ extracted: scopedTo("All Sports Medicine products") }])
    expect(result.results[0]).toMatchObject({ ok: false })
    expect((result.results[0] as { error: string }).error).toContain('"All Sports Medicine products"')
    expect(contractCreates).toHaveLength(0)
  })
})

describe("ingestExtractedContracts — facility COG re-match and accrual recompute", () => {
  const thirtyFiles = () =>
    Array.from({ length: 30 }, (_, i) => ({
      extracted: {
        ...validExtracted,
        contractName: `Batch ${i}`,
        vendorName: i % 2 === 0 ? "Arthrex" : "Stryker",
      },
    }))

  it("re-matches facility COG once per vendor for a 30-file batch, after every contract is written", async () => {
    const result = await ingestExtractedContracts(thirtyFiles())
    expect(result.created).toBe(30)
    expect(post.facilityRematch).toHaveBeenCalledTimes(2)
    expect(post.facilityRematch.mock.calls.map(([, input]) => input)).toEqual([
      { vendorId: "v-arthrex", facilityId: "fac-test" },
      { vendorId: "v-stryker", facilityId: "fac-test" },
    ])
    expect(post.order).toEqual([
      "facility-cog:v-arthrex@30",
      "facility-cog:v-stryker@30",
      "vendor-cog",
      "accruals",
    ])
    expect(vendorRematch).toHaveBeenCalledOnce()
  })

  it("recomputes accruals once for the facility, the batch's vendors and the new contracts with terms", async () => {
    await ingestExtractedContracts([
      { extracted: validExtracted },
      { extracted: { ...validExtracted, contractName: "No terms", terms: [] } },
      { extracted: { ...validExtracted, contractName: "Stryker", vendorName: "Stryker" } },
    ])
    expect(post.accruals).toHaveBeenCalledOnce()
    const [facilityIds, vendorIds, options] = post.accruals.mock.calls[0]!
    expect(facilityIds).toEqual(["fac-test"])
    expect([...vendorIds].toSorted()).toEqual(["v-arthrex", "v-stryker"])
    expect(options).toEqual({ includeContractIds: ["c-1", "c-3"] })
    expect(post.caseSupply).toHaveBeenCalledExactlyOnceWith(expect.anything(), "fac-test")
    expect(post.invalidateFacilities).toHaveBeenCalledExactlyOnceWith(["fac-test"])
    expect(post.invalidateContract.mock.calls.map(([id]) => id)).toEqual(["c-1", "c-2", "c-3"])
    expect(post.invalidateVendor.mock.calls.map(([id]) => id).toSorted()).toEqual(["v-arthrex", "v-stryker"])
  })

  it("merges facility re-match, vendor re-match and accrual failures, and still reports the contracts as created", async () => {
    post.facilityRematch.mockImplementation(async (_db, input) => {
      if (input.vendorId === "v-arthrex") throw new Error("statement timeout")
      return {}
    })
    vendorRematch.mockResolvedValue([{ step: "vendor-cog-rematch (vendor v-stryker)", reason: "deadlock" }])
    post.accruals.mockResolvedValue({ failures: [{ step: "accrual", reason: "boom", contractId: "c-1" }] })
    vi.spyOn(console, "error").mockImplementation(() => {})
    const result = await ingestExtractedContracts([
      { extracted: validExtracted },
      { extracted: { ...validExtracted, contractName: "Stryker", vendorName: "Stryker" } },
    ])
    expect(result).toMatchObject({ created: 2, failed: 0 })
    expect(result.recomputeFailures).toEqual([
      { step: "facility-cog-rematch (vendor v-arthrex)", reason: "Failed. Details are in the server log." },
      { step: "vendor-cog-rematch (vendor v-stryker)", reason: "deadlock" },
      { step: "accrual (c-1)", reason: "boom" },
    ])
    expect(post.facilityRematch).toHaveBeenCalledTimes(2)
    expect(post.accruals).toHaveBeenCalledOnce()
  })

  it("reports a thrown accrual recompute as a failure instead of failing the import", async () => {
    post.accruals.mockRejectedValue(new Error("pool exhausted"))
    vi.spyOn(console, "error").mockImplementation(() => {})
    const result = await ingestExtractedContracts([{ extracted: validExtracted }])
    expect(result.created).toBe(1)
    expect(result.recomputeFailures).toEqual([{ step: "accrual-recompute", reason: "Failed. Details are in the server log." }])
  })

  it("still reports the batch as created when analytics invalidation throws", async () => {
    post.invalidateFacilities.mockRejectedValueOnce(new Error("cache down"))
    vi.spyOn(console, "warn").mockImplementation(() => {})
    const result = await ingestExtractedContracts([{ extracted: validExtracted }])
    expect(result).toMatchObject({ created: 1, failed: 0, recomputeFailures: [] })
  })

  it("does no post-commit work when nothing was created", async () => {
    const failing: ImportableContractExtract = {
      ...validExtracted,
      terms: [{ ...validExtracted.terms![0]!, appliesTo: "Cardiology" }],
    }
    const result = await ingestExtractedContracts([{ extracted: failing }])
    expect(result).toMatchObject({ created: 0, failed: 1, recomputeFailures: [] })
    expect(post.facilityRematch).not.toHaveBeenCalled()
    expect(vendorRematch).not.toHaveBeenCalled()
    expect(post.accruals).not.toHaveBeenCalled()
    expect((await ingestExtractedContracts([])).recomputeFailures).toEqual([])
  })
})
