import { describe, it, expect, vi, beforeEach } from "vitest"

const db = vi.hoisted(() => {
  const state = {
    audit: [] as { action: string; entityId: string | null; metadata: Record<string, unknown> }[],
    contract: null as Record<string, unknown> | null,
    term: null as Record<string, unknown> | null,
    scheduleRows: [] as Record<string, unknown>[],
    contractUpdates: [] as { where: unknown; data: Record<string, unknown> }[],
    pricingUpdates: [] as { where: unknown; data: unknown }[],
    carveOutTerm: null as { id: string } | null,
    inTransaction: 0,
    writesOutsideTransaction: [] as string[],
    ownershipWheres: [] as unknown[],
  }
  return state
})

const mocks = vi.hoisted(() => ({
  requireFacility: vi.fn(),
  requireCanMutate: vi.fn(),
  requireAdmin: vi.fn(),
  recomputeAccruals: vi.fn(),
  ensureCarveOut: vi.fn(),
  populateCarveOut: vi.fn(),
  perDivision: vi.fn(),
  recomputeAccrualForContract: vi.fn(),
}))

vi.mock("@/lib/db", () => {
  const track = (name: string) => {
    if (db.inTransaction === 0) db.writesOutsideTransaction.push(name)
  }
  const prisma = {
    auditLog: {
      create: vi.fn(async ({ data }: { data: (typeof db.audit)[number] }) => {
        db.audit.push(data)
        return data
      }),
    },
    contract: {
      findFirstOrThrow: vi.fn(async ({ where }: { where: unknown }) => {
        db.ownershipWheres.push(where)
        if (!db.contract) throw new Error("not found")
        return db.contract
      }),
      findUniqueOrThrow: vi.fn(async ({ where }: { where: unknown }) => {
        db.ownershipWheres.push(where)
        if (!db.contract) throw new Error("not found")
        return db.contract
      }),
      findMany: vi.fn(async () => [{ id: "c-live" }]),
      update: vi.fn(async (args: { where: unknown; data: Record<string, unknown> }) => {
        track("contract.update")
        db.contractUpdates.push(args)
        return {}
      }),
    },
    contractAmortizationSchedule: {
      deleteMany: vi.fn(async () => {
        track("schedule.deleteMany")
        db.scheduleRows = []
        return { count: 0 }
      }),
      createMany: vi.fn(async ({ data }: { data: Record<string, unknown>[] }) => {
        track("schedule.createMany")
        db.scheduleRows = data
        return { count: data.length }
      }),
    },
    contractTerm: {
      findFirst: vi.fn(async () => db.carveOutTerm ?? db.term),
      findUniqueOrThrow: vi.fn(async () => {
        if (!db.term) throw new Error("not found")
        return db.term
      }),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => ({
        id: "t-new",
        ...data,
        contractId: "c-1",
        tiers: ((data.tiers as { create?: unknown[] } | undefined)?.create ?? []) as unknown[],
      })),
      update: vi.fn(async ({ data }: { data: Record<string, unknown> }) => ({
        ...db.term,
        ...data,
      })),
      delete: vi.fn(async () => ({})),
    },
    contractTermProduct: {
      createMany: vi.fn(async () => ({ count: 0 })),
      deleteMany: vi.fn(async () => ({ count: 0 })),
    },
    contractPricing: {
      updateMany: vi.fn(async (args: { where: unknown; data: unknown }) => {
        db.pricingUpdates.push(args)
        return { count: 15641 }
      }),
    },
    vendor: {
      findUnique: vi.fn(async () => ({ id: "v-stryker", name: "Stryker" })),
    },
    vendorCogRecord: {
      findMany: vi.fn(async () => [{ contractId: "c-deleted" }, { contractId: "c-live" }]),
      count: vi.fn(async () => 3729),
    },
    productCategory: { findMany: vi.fn(async () => []) },
    $transaction: async <T,>(fn: (tx: unknown) => Promise<T>) => {
      db.inTransaction += 1
      try {
        return await fn(prisma)
      } finally {
        db.inTransaction -= 1
      }
    },
  }
  return { prisma }
})

vi.mock("@/lib/actions/auth", () => ({
  requireFacility: mocks.requireFacility,
  requireAdmin: mocks.requireAdmin,
  requireAuth: vi.fn(),
}))
vi.mock("@/lib/actions/auth-permissions", () => ({
  requireCanMutate: mocks.requireCanMutate,
}))
vi.mock("@/lib/actions/analytics/_cache", () => ({
  invalidateContractAnalytics: vi.fn(async () => {}),
  invalidateVendorAnalytics: vi.fn(async () => {}),
  invalidateFacilitiesAnalytics: vi.fn(async () => {}),
  invalidateFacilityAnalytics: vi.fn(async () => {}),
}))
vi.mock("@/lib/contracts/recompute/after-cog-change", () => ({
  recomputeAccrualsAfterCogChange: mocks.recomputeAccruals,
  accrualRecomputeWarnings: (r: { failures: unknown[] }) => r.failures,
}))
vi.mock("@/lib/contracts/populate-carveout-terms", () => ({
  ensureCarveOutTermFromPricing: mocks.ensureCarveOut,
  populateCarveOutTermsForContract: mocks.populateCarveOut,
}))
vi.mock("@/lib/cog/vendor-cog-recompute", () => ({
  recomputeVendorCogPerDivision: mocks.perDivision,
}))
vi.mock("@/lib/actions/contracts/recompute-accrual", () => ({
  recomputeAccrualForContract: mocks.recomputeAccrualForContract,
}))
vi.mock("next/cache", () => import("@/tests/setup/next-cache-mock"))

import {
  saveCustomCapitalSchedule,
} from "@/lib/actions/contracts/capital-line-items"
import { resolvePricingCarveOut } from "@/lib/actions/pricing-files"
import { adminRematchVendorCog } from "@/lib/actions/admin/vendors"
import {
  createContractTerm,
  deleteContractTerm,
  updateContractTerm,
} from "@/lib/actions/contract-terms"
import { shouldDeriveTotalsOnEdit } from "@/lib/contracts/edit-auto-fill"
import {
  buildCustomAmortizationEntries,
  customScheduleBalanceProblem,
} from "@/lib/contracts/custom-capital-schedule"
import { pendingTermsWithUnknownType } from "@/lib/contracts/pending-extract"
import {
  storedCapitalItemsHaveCustomRows,
  withoutCustomRows,
} from "@/lib/contracts/pending-capital-items"

const MAKO_INSTALLMENTS = [80029, 100000, 120000, 140000, 160000, 183266]

function capitalContract(overrides: Record<string, unknown> = {}) {
  return {
    id: "c-1",
    name: "MAKO",
    vendorId: "v-stryker",
    additionalVendorIds: [],
    facilityId: "fac-1",
    amortizationShape: "symmetrical",
    contractFacilities: [],
    capitalLineItems: [
      {
        id: "li-1",
        description: "MAKO",
        itemNumber: null,
        serialNumber: null,
        contractTotal: 783295,
        initialSales: 0,
        interestRate: 0,
        termMonths: 72,
        paymentType: "variable",
        paymentCadence: "annual",
      },
    ],
    amortizationRows: [],
    ...overrides,
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  db.audit = []
  db.contract = capitalContract()
  db.term = null
  db.scheduleRows = []
  db.contractUpdates = []
  db.pricingUpdates = []
  db.carveOutTerm = null
  db.writesOutsideTransaction = []
  db.ownershipWheres = []
  mocks.requireFacility.mockResolvedValue({ facility: { id: "fac-1" }, user: { id: "u-1" } })
  mocks.requireCanMutate.mockResolvedValue(undefined)
  mocks.requireAdmin.mockResolvedValue({ user: { id: "admin-1" } })
  mocks.recomputeAccruals.mockResolvedValue({ failures: [] })
  mocks.ensureCarveOut.mockResolvedValue({ created: true, termId: "t-co", carveOutSkuCount: 9 })
  mocks.populateCarveOut.mockResolvedValue({ termsFound: 1, productsLinked: 9, carveOutSkuCount: 9 })
  mocks.perDivision.mockResolvedValue({
    total: 5000,
    updated: 3729,
    onContract: 1200,
    priceVariance: 71,
    offContract: 3800,
  })
  mocks.recomputeAccrualForContract.mockResolvedValue({})
})

describe("saveCustomCapitalSchedule", () => {
  const rows = MAKO_INSTALLMENTS.map((amortizationDue, i) => ({
    periodNumber: i + 1,
    amortizationDue,
  }))

  it("stores MAKO's six annual installments in one transaction and marks the contract custom", async () => {
    const result = await saveCustomCapitalSchedule("c-1", { rows })

    expect(db.writesOutsideTransaction).toEqual([])
    expect(db.scheduleRows.map((r) => Number(r.amortizationDue))).toEqual(MAKO_INSTALLMENTS)
    expect(db.scheduleRows.map((r) => r.periodNumber)).toEqual([1, 2, 3, 4, 5, 6])
    expect(Number(db.scheduleRows[0]?.openingBalance)).toBe(783295)
    expect(Number(db.scheduleRows[5]?.closingBalance)).toBe(0)
    expect(db.contractUpdates[0]?.data).toEqual({ amortizationShape: "custom" })
    expect(result.shape).toBe("custom")
    expect(result.recomputeFailures).toEqual([])
    expect(mocks.recomputeAccruals).toHaveBeenCalledWith(["fac-1"], ["v-stryker"], {
      includeContractIds: ["c-1"],
    })
  })

  it("scopes the read and the contract update to the caller's facility and requires write access", async () => {
    await saveCustomCapitalSchedule("c-1", { rows })

    expect(mocks.requireCanMutate).toHaveBeenCalledTimes(1)
    expect(JSON.stringify(db.ownershipWheres[0])).toContain("fac-1")
    expect(JSON.stringify(db.contractUpdates[0]?.where)).toContain("fac-1")

    db.contract = null
    await expect(saveCustomCapitalSchedule("c-other", { rows })).rejects.toThrow()
    expect(db.scheduleRows.map((r) => Number(r.amortizationDue))).toEqual(MAKO_INSTALLMENTS)
  })

  it("is refused for a read-only user before anything is read", async () => {
    mocks.requireCanMutate.mockRejectedValue(new Error("read only"))
    await expect(saveCustomCapitalSchedule("c-1", { rows })).rejects.toThrow("read only")
    expect(db.ownershipWheres).toEqual([])
    expect(db.scheduleRows).toEqual([])
  })

  it("audits the schedule before and after", async () => {
    db.contract = capitalContract({
      amortizationShape: "custom",
      amortizationRows: [{ periodNumber: 1, amortizationDue: 783295 }],
    })
    await saveCustomCapitalSchedule("c-1", { rows })

    expect(db.audit).toHaveLength(1)
    expect(db.audit[0]?.action).toBe("contract.capital_schedule_updated")
    expect(db.audit[0]?.entityId).toBe("c-1")
    expect(db.audit[0]?.metadata).toEqual({
      before: { shape: "custom", rows: [{ periodNumber: 1, amortizationDue: 783295 }] },
      after: { shape: "custom", rows },
    })
  })

  it("refuses per-period amounts when the contract has more than one capital item", async () => {
    const item = (capitalContract().capitalLineItems as Record<string, unknown>[])[0]!
    db.contract = capitalContract({
      capitalLineItems: [
        { ...item, contractTotal: 400000 },
        { ...item, id: "li-2", contractTotal: 383295 },
      ],
    })
    await expect(saveCustomCapitalSchedule("c-1", { rows })).rejects.toThrow(
      "need exactly one capital item, and this contract has 2",
    )
    expect(db.scheduleRows).toEqual([])
    expect(db.contractUpdates).toEqual([])
  })

  it("refuses amounts that do not pay off the financed amount", async () => {
    await expect(
      saveCustomCapitalSchedule("c-1", {
        rows: rows.map((r) => (r.periodNumber === 6 ? { ...r, amortizationDue: 100000 } : r)),
      }),
    ).rejects.toThrow("leave $83,266.00 of the $783,295.00 financed amount unpaid after period 6")
    expect(db.scheduleRows).toEqual([])
    expect(db.audit).toEqual([])
  })

  it("rejects a schedule with a gap or without a financed capital item", async () => {
    await expect(
      saveCustomCapitalSchedule("c-1", {
        rows: [
          { periodNumber: 1, amortizationDue: 10 },
          { periodNumber: 3, amortizationDue: 10 },
        ],
      }),
    ).rejects.toThrow("skips a period")
    db.contract = capitalContract({ capitalLineItems: [] })
    await expect(saveCustomCapitalSchedule("c-1", { rows })).rejects.toThrow("add a capital item")
    expect(db.scheduleRows).toEqual([])
  })

  it("goes back to the even split when the rows are cleared", async () => {
    db.contract = capitalContract({ amortizationShape: "custom" })
    const result = await saveCustomCapitalSchedule("c-1", { rows: [] })
    expect(result.shape).toBe("symmetrical")
    expect(db.contractUpdates[0]?.data).toEqual({ amortizationShape: "symmetrical" })
    expect(db.writesOutsideTransaction).toEqual([])
  })
})

describe("custom capital schedule math", () => {
  it("charges interest on the opening balance of a stored schedule", () => {
    const entries = buildCustomAmortizationEntries({
      financedPrincipal: 1000,
      annualInterestRate: 0.12,
      cadence: "quarterly",
      rows: [
        { periodNumber: 1, amortizationDue: 530 },
        { periodNumber: 2, amortizationDue: 515 },
      ],
    })
    expect(entries[0]).toMatchObject({ interestCharge: 30, principalDue: 500, closingBalance: 500 })
    expect(entries[1]).toMatchObject({ openingBalance: 500, interestCharge: 15, closingBalance: 0 })
    expect(customScheduleBalanceProblem(entries, 1000)).toBeNull()
  })

  it("accepts a schedule that lands within tolerance and names the gap otherwise", () => {
    const build = (last: number) =>
      buildCustomAmortizationEntries({
        financedPrincipal: 783295,
        annualInterestRate: 0,
        cadence: "annual",
        rows: [...MAKO_INSTALLMENTS.slice(0, 5), last].map((amortizationDue, i) => ({
          periodNumber: i + 1,
          amortizationDue,
        })),
      })
    expect(customScheduleBalanceProblem(build(183266), 783295)).toBeNull()
    expect(customScheduleBalanceProblem(build(183000), 783295)).toBeNull()
    expect(customScheduleBalanceProblem(build(100000), 783295)).toContain("$83,266.00")
    expect(customScheduleBalanceProblem(build(100000), 783295)).toContain("unpaid after period 6")
    expect(customScheduleBalanceProblem(build(300000), 783295)).toContain("more than")
  })

  it("dates stored rows by the capital item's cadence in both schedule actions", async () => {
    const { readFileSync } = await import("node:fs")
    const { join } = await import("node:path")
    const src = readFileSync(
      join(import.meta.dirname, "..", "contracts", "tie-in.ts"),
      "utf8",
    )
    expect(src.match(/period = customScheduleCadence\(lineItems\)/g)).toHaveLength(2)
    expect(src).not.toContain("period = contractCadence ?? lineItems[0]!.paymentCadence")
  })
})

describe("resolvePricingCarveOut", () => {
  it("clears the rates and audits when the user says it is not a carve-out", async () => {
    const result = await resolvePricingCarveOut({ contractId: "c-1", decision: "discard" })
    expect(result).toEqual({
      carveOutTermCreated: false,
      carveOutLinked: 0,
      ratesCleared: 15641,
      recomputeFailures: [],
    })
    expect(db.pricingUpdates).toEqual([
      { where: { contractId: "c-1", carveOutPercent: { not: null } }, data: { carveOutPercent: null } },
    ])
    expect(mocks.ensureCarveOut).not.toHaveBeenCalled()
    expect(db.audit[0]?.action).toBe("pricing.carve_out_discarded")
    expect(JSON.stringify(db.ownershipWheres[0])).toContain("fac-1")
  })

  it("refuses to clear rates a carve-out term is using", async () => {
    db.carveOutTerm = { id: "t-co" }
    await expect(
      resolvePricingCarveOut({ contractId: "c-1", decision: "discard" }),
    ).rejects.toThrow("already has a carve-out term")
    expect(db.pricingUpdates).toEqual([])
  })

  it("creates the term only as a confirmed decision, then recomputes and returns failures", async () => {
    mocks.recomputeAccruals.mockResolvedValue({ failures: [{ step: "accrual (c-1)", reason: "x" }] })
    const result = await resolvePricingCarveOut({ contractId: "c-1", decision: "create" })
    expect(mocks.ensureCarveOut).toHaveBeenCalledWith("c-1", { confirmed: true })
    expect(result.carveOutTermCreated).toBe(true)
    expect(result.carveOutLinked).toBe(9)
    expect(result.recomputeFailures).toEqual([{ step: "accrual (c-1)", reason: "x" }])
    expect(db.audit[0]?.action).toBe("pricing.carve_out_confirmed")
    expect(mocks.requireCanMutate).toHaveBeenCalled()
  })
})

describe("adminRematchVendorCog", () => {
  it("re-matches per division, reports the stale rows and audits", async () => {
    const result = await adminRematchVendorCog("v-stryker")
    expect(mocks.requireAdmin).toHaveBeenCalledTimes(1)
    expect(mocks.perDivision).toHaveBeenCalledWith("v-stryker")
    expect(result).toEqual({
      ok: true,
      data: {
        total: 5000,
        updated: 3729,
        onContract: 1200,
        priceVariance: 71,
        offContract: 3800,
        staleBefore: 3729,
      },
    })
    expect(db.audit[0]).toMatchObject({
      action: "vendor_cog.rematched",
      entityId: "v-stryker",
      metadata: { rowsOnDeletedContractsBefore: 3729, deletedContractIds: ["c-deleted"], updated: 3729 },
    })
  })

  it("does nothing for a caller who is not an admin", async () => {
    mocks.requireAdmin.mockRejectedValue(new Error("NEXT_REDIRECT"))
    const result = await adminRematchVendorCog("v-stryker")
    expect(result.ok).toBe(false)
    expect(mocks.perDivision).not.toHaveBeenCalled()
    expect(db.audit).toEqual([])
  })
})

describe("contract term changes are audited", () => {
  const storedTerm = {
    id: "t-1",
    contractId: "c-1",
    termName: "Merit Rebate",
    termType: "spend_rebate",
    baselineType: "spend_based",
    evaluationPeriod: "annual",
    paymentTiming: "quarterly",
    appliesTo: "all_products",
    rebateMethod: "cumulative",
    effectiveStart: new Date("2023-06-07T00:00:00Z"),
    effectiveEnd: new Date("2027-12-31T00:00:00Z"),
    categories: [],
    tiers: [
      { tierNumber: 1, spendMin: 0, rebateType: "percent_of_spend", rebateValue: 0.1 },
    ],
    products: [],
  }

  it("records the new term on create", async () => {
    await createContractTerm({
      contractId: "c-1",
      termName: "Merit Rebate",
      termType: "spend_rebate",
      baselineType: "spend_based",
      evaluationPeriod: "annual",
      paymentTiming: "quarterly",
      appliesTo: "all_products",
      rebateMethod: "cumulative",
      effectiveStart: "2023-06-07",
      effectiveEnd: "2027-12-31",
      tiers: [{ tierNumber: 1, spendMin: 0, rebateType: "percent_of_spend", rebateValue: 0.1 }],
    })
    expect(db.audit).toHaveLength(1)
    expect(db.audit[0]).toMatchObject({
      action: "contract_term.created",
      entityId: "t-new",
      metadata: {
        contractId: "c-1",
        before: null,
        after: { termName: "Merit Rebate", termType: "spend_rebate", appliesTo: "all_products" },
      },
    })
  })

  it("records before, after and the changed fields on update, and nothing when nothing changed", async () => {
    db.term = storedTerm
    await updateContractTerm("t-1", { evaluationPeriod: "quarterly" })
    expect(db.audit).toHaveLength(1)
    expect(db.audit[0]).toMatchObject({
      action: "contract_term.updated",
      entityId: "t-1",
      metadata: {
        changedFields: ["evaluationPeriod"],
        before: { evaluationPeriod: "annual" },
        after: { evaluationPeriod: "quarterly" },
      },
    })

    db.audit = []
    await updateContractTerm("t-1", { evaluationPeriod: "annual" })
    expect(db.audit).toEqual([])
  })

  it("records the deleted term", async () => {
    db.term = storedTerm
    await deleteContractTerm("t-1")
    expect(db.audit).toHaveLength(1)
    expect(db.audit[0]).toMatchObject({
      action: "contract_term.deleted",
      entityId: "t-1",
      metadata: {
        contractId: "c-1",
        after: null,
        before: {
          termName: "Merit Rebate",
          tiers: [{ tierNumber: 1, rebateType: "percent_of_spend", rebateValue: 0.1 }],
        },
      },
    })
  })
})

describe("term refinements also apply on update", () => {
  const scoped = {
    id: "t-1",
    contractId: "c-1",
    termName: "Distal Rebate",
    termType: "spend_rebate",
    baselineType: "spend_based",
    evaluationPeriod: "annual",
    paymentTiming: "quarterly",
    appliesTo: "all_products",
    rebateMethod: "cumulative",
    effectiveStart: new Date("2024-01-01T00:00:00Z"),
    effectiveEnd: new Date("2024-12-31T00:00:00Z"),
    categories: [] as string[],
    tiers: [],
    products: [],
  }

  it("refuses to scope a term to a category without choosing one", async () => {
    db.term = scoped
    await expect(
      updateContractTerm("t-1", { appliesTo: "specific_category", scopedCategoryIds: [] }),
    ).rejects.toThrow("no category is chosen")
    expect(db.audit).toEqual([])
  })

  it("leaves an unrelated edit of a legacy unscoped term alone", async () => {
    db.term = { ...scoped, appliesTo: "specific_category" }
    await expect(updateContractTerm("t-1", { termName: "Distal Rebate 2025" })).resolves.toBeTruthy()
  })

  it("changes only the fields it was given, never resetting the rest to schema defaults", async () => {
    db.term = {
      ...scoped,
      termType: "volume_rebate",
      baselineType: "volume_based",
      evaluationPeriod: "quarterly",
      paymentTiming: "annual",
      appliesTo: "specific_items",
      rebateMethod: "marginal",
    }
    const updated = await updateContractTerm("t-1", { termName: "Renamed" })
    expect(updated).toMatchObject({
      termName: "Renamed",
      termType: "volume_rebate",
      baselineType: "volume_based",
      evaluationPeriod: "quarterly",
      paymentTiming: "annual",
      appliesTo: "specific_items",
      rebateMethod: "marginal",
    })
    expect(db.audit[0]?.metadata.changedFields).toEqual(["termName"])
  })

  it("refuses marginal on a term type that has no tier ladder", async () => {
    db.term = { ...scoped, termType: "locked_pricing" }
    await expect(updateContractTerm("t-1", { rebateMethod: "marginal" })).rejects.toThrow(
      "Marginal applies only",
    )
    db.term = { ...scoped, rebateMethod: "marginal" }
    await expect(updateContractTerm("t-1", { termType: "fixed_fee" })).rejects.toThrow(
      "Marginal applies only",
    )
    db.term = scoped
    await expect(updateContractTerm("t-1", { rebateMethod: "marginal" })).resolves.toBeTruthy()
  })
})

describe("pending submissions", () => {
  it("names terms whose type approval cannot save, and ignores placeholders", () => {
    expect(
      pendingTermsWithUnknownType([
        { termName: "Mystery", termType: "something_else" },
        { termName: "Untyped" },
        { termName: "Growth", termType: "growth_rebate" },
        { termName: "N/A", termType: "null" },
        { termName: "Spend", termType: "spend_rebate" },
      ]),
    ).toEqual([
      { termName: "Mystery", termType: "something_else" },
      { termName: "Untyped", termType: "none" },
    ])
  })

  it("refuses approval instead of dropping the term", async () => {
    const { readFileSync } = await import("node:fs")
    const { join } = await import("node:path")
    const src = readFileSync(join(import.meta.dirname, "..", "pending-contracts.ts"), "utf8")
    const guard = src.indexOf("pendingTermsWithUnknownType(pending.terms)")
    expect(guard).toBeGreaterThan(-1)
    expect(src.indexOf("extractPendingTerms(pending.terms")).toBeGreaterThan(guard)
    expect(src).toContain("Approving would drop")
  })

  it("keeps per-period capital rows unless the vendor switches to an even split", () => {
    const items = [
      {
        description: "Mako",
        contractTotal: 783295,
        initialSales: 0,
        interestRate: 0,
        termMonths: 72,
        paymentType: "variable",
        paymentCadence: "annual",
        customRows: [{ periodNumber: 1, amortizationDue: 80029 }],
      },
    ]
    expect(storedCapitalItemsHaveCustomRows(items)).toBe(true)
    expect(storedCapitalItemsHaveCustomRows([{ ...items[0], customRows: [] }])).toBe(false)
    expect(storedCapitalItemsHaveCustomRows(null)).toBe(false)
    const stripped = withoutCustomRows(items)
    expect(stripped).toEqual([
      {
        description: "Mako",
        itemNumber: null,
        serialNumber: null,
        contractTotal: 783295,
        initialSales: 0,
        interestRate: 0,
        termMonths: 72,
        paymentType: "fixed",
        paymentCadence: "annual",
      },
    ])
  })
})

describe("recompute audit", () => {
  it("is written for the Recompute Earned Rebates button only", async () => {
    const { readFileSync } = await import("node:fs")
    const { join } = await import("node:path")
    const root = join(import.meta.dirname, "..", "..", "..")
    const action = readFileSync(join(root, "lib/actions/contracts/recompute-accrual.ts"), "utf8")
    expect(action).toContain('options?.trigger === "recompute_button"')
    const button = readFileSync(join(root, "components/contracts/contract-transactions.tsx"), "utf8")
    expect(button).toContain('trigger: "recompute_button"')
    const terms = readFileSync(join(root, "lib/actions/contract-terms.ts"), "utf8")
    expect(terms).toContain("await recomputeAccrualForContract(contractId)")
    const edit = readFileSync(join(root, "components/contracts/edit-contract-client.tsx"), "utf8")
    expect(edit).toContain("await recomputeAccrualForContract(contractId)")
  })
})

describe("editing a contract keeps a stored total value", () => {
  it("derives totals from COG only when nothing is stored", () => {
    expect(shouldDeriveTotalsOnEdit(10888027)).toBe(false)
    expect(shouldDeriveTotalsOnEdit("10888027.00")).toBe(false)
    expect(shouldDeriveTotalsOnEdit(0)).toBe(true)
    expect(shouldDeriveTotalsOnEdit(null)).toBe(true)
    expect(shouldDeriveTotalsOnEdit(undefined)).toBe(true)
  })

  it("gates the edit form's COG derivation on it", async () => {
    const { readFileSync } = await import("node:fs")
    const { join } = await import("node:path")
    const src = readFileSync(
      join(import.meta.dirname, "..", "..", "..", "components", "contracts", "edit-contract-client.tsx"),
      "utf8",
    )
    const gate = src.indexOf("shouldDeriveTotalsOnEdit(initialFormValues.totalValue)")
    const derive = src.indexOf("await deriveContractTotalFromCOG(")
    expect(gate).toBeGreaterThan(-1)
    expect(derive).toBeGreaterThan(gate)
  })
})
