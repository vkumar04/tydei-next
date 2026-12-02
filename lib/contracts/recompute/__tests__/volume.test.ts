import { describe, it, expect, vi, beforeEach } from "vitest"

type CaseRow = {
  id: string
  dateOfSurgery: Date
  procedures: Array<{ cptCode: string }>
}
type CogRow = {
  transactionDate: Date
  quantity: number
  extendedPrice: number | null
  vendorId?: string
}

let caseRows: CaseRow[] = []
let cogRows: CogRow[] = []
const createManyCalls: Array<{
  data: Array<{ rebateEarned: number; payPeriodStart: Date; payPeriodEnd: Date; notes: string }>
}> = []

vi.mock("@/lib/db", () => ({
  prisma: {
    $executeRaw: vi.fn(async () => 0),
    $transaction: async (fn: (tx: unknown) => unknown) =>
      fn((await import("@/lib/db")).prisma),
    case: {
      findMany: vi.fn(async () => caseRows),
    },
    cOGRecord: {
      findMany: vi.fn(
        async ({
          where,
          select,
        }: {
          where: { vendorId?: string | { in: string[] } }
          select: Record<string, boolean>
        }) => {
          const vendorOk = (rowVendor: string): boolean => {
            const v = where.vendorId
            if (v === undefined) return true
            if (typeof v === "string") return v === rowVendor
            return v.in.includes(rowVendor)
          }
          return cogRows
            .filter((r) => vendorOk(r.vendorId ?? VENDOR))
            .map((r) => {
              const out: Record<string, unknown> = {}
              if (select.transactionDate) out.transactionDate = r.transactionDate
              if (select.quantity) out.quantity = r.quantity
              if (select.extendedPrice) out.extendedPrice = r.extendedPrice
              return out
            })
        },
      ),
    },
    rebate: { findMany: vi.fn().mockResolvedValue([]),
      deleteMany: vi.fn(async () => ({ count: 0 })),
      createMany: vi.fn(async (args: { data: typeof createManyCalls[number]["data"] }) => {
        createManyCalls.push({ data: args.data })
        return { count: args.data.length }
      }),
    },
  },
}))

import { recomputeVolumeAccrualForTerm } from "@/lib/contracts/recompute/volume"

const FACILITY = "fac_test"
const CONTRACT = "ct_test"
const VENDOR = "vd_test"
const START = new Date(Date.UTC(2024, 0, 1))
const END = new Date(Date.UTC(2024, 11, 31))

function baseTerm(overrides: Partial<{
  cptCodes: string[]
  vendorId: string | null
  vendorIds: string[] | null
  evaluationPeriod: string | null
  rebateMethod: string | null
  appliesTo: string | null
  categories: string[]
  tiers: Array<{
    tierNumber: number
    tierName: string | null
    spendMin: unknown
    spendMax: unknown
    volumeMin?: number | null
    volumeMax?: number | null
    rebateValue: unknown
    rebateType?: string | null
  }>
}>) {
  return {
    id: "term_test",
    cptCodes: overrides.cptCodes ?? [],
    vendorId: "vendorId" in overrides ? overrides.vendorId : VENDOR,
    vendorIds: overrides.vendorIds ?? null,
    categories: overrides.categories ?? [],
    appliesTo: overrides.appliesTo ?? "all_products",
    rebateMethod: overrides.rebateMethod ?? "cumulative",
    evaluationPeriod: overrides.evaluationPeriod ?? "annual",
    effectiveStart: START,
    effectiveEnd: END,
    tiers: overrides.tiers ?? [],
  }
}

beforeEach(() => {
  caseRows = []
  cogRows = []
  createManyCalls.length = 0
})

describe("recomputeVolumeAccrualForTerm — CPT path + percent_of_spend", () => {
  it("pays bucketSpend × fraction (not occurrences × rate × 100)", async () => {
    const cptDay = new Date(Date.UTC(2024, 5, 15))
    caseRows = Array.from({ length: 10 }, (_, i) => ({
      id: `case_${i}`,
      dateOfSurgery: cptDay,
      procedures: [{ cptCode: "12345" }],
    }))
    cogRows = [
      {
        transactionDate: cptDay,
        quantity: 0,
        extendedPrice: 100_000,
      },
    ]
    const term = baseTerm({
      cptCodes: ["12345"],
      tiers: [
        {
          tierNumber: 1,
          tierName: null,
          spendMin: 0,
          spendMax: null,
          volumeMin: 0,
          volumeMax: null,
          rebateValue: 0.02,
          rebateType: "percent_of_spend",
        },
      ],
    })
    await recomputeVolumeAccrualForTerm({
      contractId: CONTRACT,
      facilityId: FACILITY,
      contractEffectiveDate: START,
      contractExpirationDate: END,
      term,
    })
    expect(createManyCalls.length).toBe(1)
    const rows = createManyCalls[0].data
    expect(rows.length).toBe(1)
    expect(rows[0].rebateEarned).toBeCloseTo(2_000, 6)
    expect(rows[0].notes).toContain("spend=$100000.00")
  })

  it("per-unit tier regression: rebateEarned = occurrences × $/unit", async () => {
    const cptDay = new Date(Date.UTC(2024, 5, 15))
    caseRows = Array.from({ length: 10 }, (_, i) => ({
      id: `case_${i}`,
      dateOfSurgery: cptDay,
      procedures: [{ cptCode: "12345" }],
    }))
    const term = baseTerm({
      cptCodes: ["12345"],
      tiers: [
        {
          tierNumber: 1,
          tierName: null,
          spendMin: 0,
          spendMax: null,
          volumeMin: 0,
          volumeMax: null,
          rebateValue: 5,
          rebateType: "fixed_rebate_per_unit",
        },
      ],
    })
    await recomputeVolumeAccrualForTerm({
      contractId: CONTRACT,
      facilityId: FACILITY,
      contractEffectiveDate: START,
      contractExpirationDate: END,
      term,
    })
    expect(createManyCalls.length).toBe(1)
    const rows = createManyCalls[0].data
    expect(rows[0].rebateEarned).toBeCloseTo(50, 6)
  })

  it("marginal + percent_of_spend prorates bucket spend by per-tier occurrence slice", async () => {
    const cptDay = new Date(Date.UTC(2024, 5, 15))
    caseRows = Array.from({ length: 15 }, (_, i) => ({
      id: `case_${i}`,
      dateOfSurgery: cptDay,
      procedures: [{ cptCode: "12345" }],
    }))
    cogRows = [
      { transactionDate: cptDay, quantity: 0, extendedPrice: 50_000 },
    ]
    const term = baseTerm({
      cptCodes: ["12345"],
      rebateMethod: "marginal",
      tiers: [
        {
          tierNumber: 1,
          tierName: null,
          spendMin: 0,
          spendMax: null,
          volumeMin: 0,
          volumeMax: 10,
          rebateValue: 0.01,
          rebateType: "percent_of_spend",
        },
        {
          tierNumber: 2,
          tierName: null,
          spendMin: 0,
          spendMax: null,
          volumeMin: 10,
          volumeMax: null,
          rebateValue: 0.02,
          rebateType: "percent_of_spend",
        },
      ],
    })
    await recomputeVolumeAccrualForTerm({
      contractId: CONTRACT,
      facilityId: FACILITY,
      contractEffectiveDate: START,
      contractExpirationDate: END,
      term,
    })
    const rows = createManyCalls[0].data
    expect(rows.length).toBe(1)
    expect(rows[0].rebateEarned).toBeCloseTo(666.67, 1)
    expect(rows[0].rebateEarned).not.toBeCloseTo(1000, 1)
  })

  it("mixed tiers: hits the percent_of_spend tier and pays on spend, not occurrences", async () => {
    const cptDay = new Date(Date.UTC(2024, 5, 15))
    caseRows = Array.from({ length: 15 }, (_, i) => ({
      id: `case_${i}`,
      dateOfSurgery: cptDay,
      procedures: [{ cptCode: "12345" }],
    }))
    cogRows = [
      {
        transactionDate: cptDay,
        quantity: 0,
        extendedPrice: 50_000,
      },
    ]
    const term = baseTerm({
      cptCodes: ["12345"],
      tiers: [
        {
          tierNumber: 1,
          tierName: null,
          spendMin: 0,
          spendMax: null,
          volumeMin: 0,
          volumeMax: 10,
          rebateValue: 5,
          rebateType: "fixed_rebate_per_unit",
        },
        {
          tierNumber: 2,
          tierName: null,
          spendMin: 0,
          spendMax: null,
          volumeMin: 10,
          volumeMax: null,
          rebateValue: 0.02,
          rebateType: "percent_of_spend",
        },
      ],
    })
    await recomputeVolumeAccrualForTerm({
      contractId: CONTRACT,
      facilityId: FACILITY,
      contractEffectiveDate: START,
      contractExpirationDate: END,
      term,
    })
    const rows = createManyCalls[0].data
    expect(rows.length).toBe(1)
    expect(rows[0].rebateEarned).toBeCloseTo(1_000, 6)
    expect(rows[0].rebateEarned).not.toBeCloseTo(30, 6)
  })
})

describe("recomputeVolumeAccrualForTerm — COG fallback + all-products", () => {
  it("counts qty across all in-scope COG records when volumeType=all_products + cptCodes empty", async () => {
    const day = new Date(Date.UTC(2024, 5, 15))
    cogRows = [
      { transactionDate: day, quantity: 12, extendedPrice: 0 },
      { transactionDate: day, quantity: 8, extendedPrice: 0 },
    ]
    const term = baseTerm({
      cptCodes: [],
      appliesTo: "all_products",
      tiers: [
        {
          tierNumber: 1,
          tierName: null,
          spendMin: 0,
          spendMax: null,
          volumeMin: 0,
          volumeMax: null,
          rebateValue: 5,
          rebateType: "fixed_rebate_per_unit",
        },
      ],
    })
    await recomputeVolumeAccrualForTerm({
      contractId: CONTRACT,
      facilityId: FACILITY,
      contractEffectiveDate: START,
      contractExpirationDate: END,
      term,
    })
    expect(createManyCalls.length).toBe(1)
    const rows = createManyCalls[0].data
    expect(rows[0].rebateEarned).toBeCloseTo(100, 6)
  })

  it("per-unit tier: rebateEarned = sum(quantity) × $/unit", async () => {
    const day = new Date(Date.UTC(2024, 5, 15))
    cogRows = [
      { transactionDate: day, quantity: 12, extendedPrice: 0 },
      { transactionDate: day, quantity: 8, extendedPrice: 0 },
    ]
    const term = baseTerm({
      cptCodes: [],
      appliesTo: "all_products",
      tiers: [
        {
          tierNumber: 1,
          tierName: null,
          spendMin: 0,
          spendMax: null,
          volumeMin: 0,
          volumeMax: null,
          rebateValue: 5,
          rebateType: "fixed_rebate_per_unit",
        },
      ],
    })
    await recomputeVolumeAccrualForTerm({
      contractId: CONTRACT,
      facilityId: FACILITY,
      contractEffectiveDate: START,
      contractExpirationDate: END,
      term,
    })
    expect(createManyCalls.length).toBe(1)
    const rows = createManyCalls[0].data
    expect(rows[0].rebateEarned).toBeCloseTo(100, 6)
  })
})

describe("volume COG fallback — vendor scope (bugs.rtfd 2026-06-11 A5)", () => {
  const ADDITIONAL_VENDOR = "vd_additional"
  const perUnitLadder = [
    {
      tierNumber: 1,
      tierName: null,
      spendMin: 0,
      spendMax: null,
      volumeMin: 0,
      volumeMax: 1000,
      rebateValue: 5,
      rebateType: "fixed_rebate_per_unit",
    },
    {
      tierNumber: 2,
      tierName: null,
      spendMin: 0,
      spendMax: null,
      volumeMin: 1000,
      volumeMax: 2000,
      rebateValue: 9,
      rebateType: "fixed_rebate_per_unit",
    },
    {
      tierNumber: 3,
      tierName: null,
      spendMin: 0,
      spendMax: null,
      volumeMin: 2000,
      volumeMax: null,
      rebateValue: 11,
      rebateType: "fixed_rebate_per_unit",
    },
  ]

  it("control: single-vendor contract accrues units × per-unit rate", async () => {
    const day = new Date(Date.UTC(2024, 5, 15))
    cogRows = [
      { transactionDate: day, quantity: 12, extendedPrice: 0, vendorId: VENDOR },
      { transactionDate: day, quantity: 8, extendedPrice: 0, vendorId: VENDOR },
    ]
    const term = baseTerm({ cptCodes: [], tiers: perUnitLadder })
    await recomputeVolumeAccrualForTerm({
      contractId: CONTRACT,
      facilityId: FACILITY,
      contractEffectiveDate: START,
      contractExpirationDate: END,
      term,
    })
    expect(createManyCalls.length).toBe(1)
    expect(createManyCalls[0].data[0].rebateEarned).toBeCloseTo(100, 6)
  })

  it("grouped contract (dispatcher shape): COG rows under an additionalVendorId accrue", async () => {
    const day = new Date(Date.UTC(2024, 5, 15))
    cogRows = [
      {
        transactionDate: day,
        quantity: 20,
        extendedPrice: 0,
        vendorId: ADDITIONAL_VENDOR,
      },
    ]
    const term = baseTerm({
      cptCodes: [],
      vendorId: VENDOR,
      vendorIds: [VENDOR, ADDITIONAL_VENDOR],
      tiers: perUnitLadder,
    })
    await recomputeVolumeAccrualForTerm({
      contractId: CONTRACT,
      facilityId: FACILITY,
      contractEffectiveDate: START,
      contractExpirationDate: END,
      term,
    })
    expect(createManyCalls.length).toBe(1)
    expect(createManyCalls[0].data[0].rebateEarned).toBeCloseTo(100, 6)
  })

  it("vendor set ONLY from vendorIds (no primary vendorId) still accrues", async () => {
    const day = new Date(Date.UTC(2024, 5, 15))
    cogRows = [
      {
        transactionDate: day,
        quantity: 20,
        extendedPrice: 0,
        vendorId: ADDITIONAL_VENDOR,
      },
    ]
    const term = baseTerm({
      cptCodes: [],
      vendorId: null,
      vendorIds: [ADDITIONAL_VENDOR],
      tiers: perUnitLadder,
    })
    await recomputeVolumeAccrualForTerm({
      contractId: CONTRACT,
      facilityId: FACILITY,
      contractEffectiveDate: START,
      contractExpirationDate: END,
      term,
    })
    expect(createManyCalls.length).toBe(1)
    expect(createManyCalls[0].data[0].rebateEarned).toBeCloseTo(100, 6)
  })

  it("truly vendor-less term (no vendorId, no vendorIds) stays a noop", async () => {
    const day = new Date(Date.UTC(2024, 5, 15))
    cogRows = [{ transactionDate: day, quantity: 20, extendedPrice: 0 }]
    const term = baseTerm({
      cptCodes: [],
      vendorId: null,
      vendorIds: null,
      tiers: perUnitLadder,
    })
    const r = await recomputeVolumeAccrualForTerm({
      contractId: CONTRACT,
      facilityId: FACILITY,
      contractEffectiveDate: START,
      contractExpirationDate: END,
      term,
    })
    expect(r).toEqual({ inserted: 0, sumEarned: 0 })
    expect(createManyCalls.length).toBe(0)
  })

  it("tier selected by cumulative units: 802 units → tier 1 @ $5.00 → $4,010", async () => {
    const day = new Date(Date.UTC(2024, 5, 15))
    cogRows = [
      { transactionDate: day, quantity: 802, extendedPrice: 0, vendorId: VENDOR },
    ]
    const term = baseTerm({
      cptCodes: [],
      evaluationPeriod: "monthly",
      tiers: perUnitLadder,
    })
    await recomputeVolumeAccrualForTerm({
      contractId: CONTRACT,
      facilityId: FACILITY,
      contractEffectiveDate: START,
      contractExpirationDate: END,
      term,
    })
    expect(createManyCalls.length).toBe(1)
    const june = createManyCalls[0].data.find((r) =>
      r.payPeriodStart.toISOString().startsWith("2024-06"),
    )
    expect(june).toBeDefined()
    expect(june!.rebateEarned).toBeCloseTo(4_010, 6)
    expect(june!.notes).toContain("802 units")
  })

  it("PINS DESIGN (W1.W-B1): an in-progress annual period writes NO rows yet", async () => {
    const now = new Date()
    const start = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 8, 1),
    )
    const end = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 16, 1),
    )
    const purchaseDay = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 2, 15),
    )
    cogRows = [
      {
        transactionDate: purchaseDay,
        quantity: 802,
        extendedPrice: 0,
        vendorId: VENDOR,
      },
    ]
    const term = {
      ...baseTerm({ cptCodes: [], tiers: perUnitLadder }),
      effectiveStart: start,
      effectiveEnd: end,
      evaluationPeriod: "annual",
    }
    const r = await recomputeVolumeAccrualForTerm({
      contractId: CONTRACT,
      facilityId: FACILITY,
      contractEffectiveDate: start,
      contractExpirationDate: end,
      term,
    })
    expect(r).toEqual({ inserted: 0, sumEarned: 0 })
    expect(createManyCalls.length).toBe(0)
  })
})
