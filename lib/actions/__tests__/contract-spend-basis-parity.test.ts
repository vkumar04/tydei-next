import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { formatTierDollarAnnotation } from "@/lib/contracts/tier-rebate-label"
import { formatCurrency } from "@/lib/formatting"
import { termTierBasis, type TermTierState } from "@/lib/contracts/term-tier-basis"
import { calculateRenewalRisk } from "@/lib/contracts/renewal-risk"

type CogRow = {
  facilityId: string
  vendorId: string
  contractId: string | null
  matchStatus: string
  category: string
  vendorItemNo: string
  transactionDate: Date
  extendedPrice: number
}

type DateRange = { gte?: Date; lte?: Date }
type CogWhere = {
  facilityId?: string | { in: string[] }
  contractId?: string | { in: string[] }
  matchStatus?: { in: string[] }
  vendorId?: { in: string[] }
  transactionDate?: DateRange
  category?: { in: string[] }
  OR?: Array<{ contractId: string | null }>
}

const NOW = new Date("2026-12-01T12:00:00Z")
let cogRows: CogRow[] = []

function contractIdMatches(filter: CogWhere["contractId"], value: string | null): boolean {
  if (!filter) return true
  if (typeof filter === "string") return value === filter
  return value !== null && filter.in.includes(value)
}

function orMatches(where: CogWhere, value: string | null): boolean {
  if (!where.OR) return true
  return where.OR.some((branch) => branch.contractId === value)
}

function rowsWhere(where: CogWhere): CogRow[] {
  return cogRows.filter((r) => {
    const fac = where.facilityId
    if (typeof fac === "string" && r.facilityId !== fac) return false
    if (fac && typeof fac !== "string" && !fac.in.includes(r.facilityId)) return false
    if (!contractIdMatches(where.contractId, r.contractId)) return false
    if (!orMatches(where, r.contractId)) return false
    if (where.matchStatus && !where.matchStatus.in.includes(r.matchStatus)) return false
    if (where.vendorId && !where.vendorId.in.includes(r.vendorId)) return false
    if (where.category && !where.category.in.includes(r.category)) return false
    const d = where.transactionDate
    if (d?.gte && r.transactionDate < d.gte) return false
    if (d?.lte && r.transactionDate > d.lte) return false
    return true
  })
}

function sumWhere(where: CogWhere): number {
  return cogRows
    .filter((r) => {
      const fac = where.facilityId
      if (typeof fac === "string" && r.facilityId !== fac) return false
      if (fac && typeof fac !== "string" && !fac.in.includes(r.facilityId)) return false
      if (!contractIdMatches(where.contractId, r.contractId)) return false
    if (!orMatches(where, r.contractId)) return false
      if (where.vendorId && !where.vendorId.in.includes(r.vendorId)) return false
      if (where.category && !where.category.in.includes(r.category)) return false
      const d = where.transactionDate
      if (d?.gte && r.transactionDate < d.gte) return false
      if (d?.lte && r.transactionDate > d.lte) return false
      return true
    })
    .reduce((s, r) => s + r.extendedPrice, 0)
}

const spendTier = (n: number, spendMin: number, rebateValue: number) => ({
  id: `tier-${n}`,
  tierNumber: n,
  tierName: null,
  spendMin,
  spendMax: null,
  rebateType: "percent_of_spend",
  rebateValue,
})

const spendTerm = {
  id: "term-spend",
  termName: "Spend Rebate",
  termType: "spend_rebate",
  appliesTo: "all_products",
  categories: [] as string[],
  evaluationPeriod: "annual",
  rebateMethod: "cumulative",
  effectiveStart: null,
  effectiveEnd: null,
  createdAt: new Date("2022-01-01"),
  tiers: [
    spendTier(1, 0, 0.1),
    spendTier(2, 1_500_000, 0.15),
    spendTier(3, 2_000_000, 0.2),
  ],
}

const carveOutTerm = {
  id: "term-carve",
  termName: "Carve Out",
  termType: "carve_out",
  appliesTo: "specific_category",
  categories: ["Biologics"],
  evaluationPeriod: "annual",
  rebateMethod: "cumulative",
  effectiveStart: null,
  effectiveEnd: null,
  createdAt: new Date("2022-01-02"),
  tiers: [spendTier(1, 0, 0)],
}

const contractRow = {
  id: "c-1",
  status: "active",
  facilityId: "fac-1",
  vendorId: "v-sn",
  additionalVendorIds: [] as string[],
  effectiveDate: new Date("2022-01-01T00:00:00Z"),
  expirationDate: new Date("2027-12-31T00:00:00Z"),
  totalValue: 12_000_000,
  complianceRate: null,
  productCategory: null,
  contractCategories: [],
  rebates: [],
  periods: [],
  terms: [spendTerm, carveOutTerm],
}

vi.mock("@/lib/db", () => ({
  prisma: {
    contract: {
      findUniqueOrThrow: vi.fn(async () => contractRow),
      findFirst: vi.fn(async () => contractRow),
    },
    contractPeriod: {
      findFirst: vi.fn(async () => null),
      aggregate: vi.fn(async () => ({ _sum: { totalSpend: null } })),
      groupBy: vi.fn(async () => []),
    },
    cOGRecord: {
      findFirst: vi.fn(async ({ where }: { where: { transactionDate: { lte: Date } } }) =>
        cogRows
          .filter((r) => r.transactionDate <= where.transactionDate.lte)
          .sort((a, b) => b.transactionDate.getTime() - a.transactionDate.getTime())[0] ?? null,
      ),
      findMany: vi.fn(async ({ where }: { where: CogWhere }) => rowsWhere(where)),
      aggregate: vi.fn(async ({ where }: { where: CogWhere }) => ({
        _sum: { extendedPrice: sumWhere(where), quantity: null },
        _max: { transactionDate: null },
      })),
      groupBy: vi.fn(async ({ by, where }: { by: string[]; where: CogWhere }) => {
        if (by.join() !== "contractId") {
          return [{ category: "Joint Replacement" }, { category: "Biologics" }]
        }
        const ids = where.contractId && typeof where.contractId !== "string" ? where.contractId.in : []
        return ids.map((contractId) => ({
          contractId,
          _sum: {
            extendedPrice: rowsWhere({ ...where, contractId }).reduce(
              (sum, r) => sum + r.extendedPrice,
              0,
            ),
          },
        }))
      }),
    },
    vendor: { findMany: vi.fn(async () => []) },
    contractPricing: { findMany: vi.fn(async () => []) },
    rebate: { findMany: vi.fn(async () => []) },
    alert: { count: vi.fn(async () => 0) },
    invoiceLineItem: { findMany: vi.fn(async () => []) },
  },
}))

vi.mock("@/lib/actions/auth", () => ({
  requireFacility: vi.fn(async () => ({
    facility: { id: "fac-1" },
    user: { id: "user-1" },
  })),
}))

vi.mock("@/lib/categories/resolve", () => ({
  loadConfirmedCategoryMap: vi.fn(async () => new Map<string, string>()),
  applyConfirmedCategoryMapToNames: (names: string[]) => names,
}))

vi.mock("@/lib/serialize", () => ({ serialize: <T,>(x: T) => x }))

import { prisma } from "@/lib/db"
import { getContract } from "@/lib/actions/contracts/get-contract"
import { getContractPerformance } from "@/lib/actions/contracts/performance-read"

function row(
  overrides: Partial<CogRow> & Pick<CogRow, "extendedPrice" | "transactionDate">,
): CogRow {
  return {
    facilityId: "fac-1",
    vendorId: "v-sn",
    contractId: null,
    matchStatus: overrides.contractId ? "on_contract" : "off_contract_item",
    category: "Joint Replacement",
    vendorItemNo: "SKU-1",
    ...overrides,
  }
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(NOW)
  cogRows = [
    row({ contractId: "c-1", extendedPrice: 243_972, transactionDate: new Date("2026-06-15") }),
    row({ extendedPrice: 1_556_028, transactionDate: new Date("2026-04-10") }),
    row({ extendedPrice: 3_910_000, transactionDate: new Date("2024-06-10") }),
    row({ extendedPrice: 2_140_000, transactionDate: new Date("2023-06-10") }),
    row({ extendedPrice: 900_000, transactionDate: new Date("2027-03-01") }),
    row({ vendorId: "v-other", extendedPrice: 5_000_000, transactionDate: new Date("2026-05-01") }),
    row({ facilityId: "fac-2", extendedPrice: 7_000_000, transactionDate: new Date("2026-05-01") }),
  ]
})

afterEach(() => {
  vi.useRealTimers()
})

describe("contract detail spend basis — header, Rebates & Tiers, Overview utilization", () => {
  it("measures the Rebates & Tiers projection and the utilization panel on the vendor's spend in scope, matched or not", async () => {
    const detail = (await getContract("c-1")) as unknown as {
      currentSpend: number
      currentSpendSource: string
      termScopedSpend: Record<string, number>
    }
    const perf = await getContractPerformance("c-1")

    const termSpend = detail.termScopedSpend["term-spend"]
    expect(termSpend).toBe(243_972 + 1_556_028)

    expect(perf.utilization).not.toBeNull()
    const utilization = perf.utilization!
    const tier2Rate = 0.15
    expect(utilization.actualRebate).toBeCloseTo(tier2Rate * termSpend, 2)
    expect(utilization.maxPossibleRebate).toBeCloseTo(0.2 * termSpend, 2)

    const projection = formatTierDollarAnnotation(
      {
        tierNumber: 2,
        spendMin: 1_500_000,
        spendMax: null,
        rebateType: "percent_of_spend",
        rebateValue: tier2Rate,
      },
      termSpend,
      2,
      false,
      "cumulative",
    )
    expect(projection).toContain(formatCurrency(utilization.actualRebate))
  })

  it("keeps the header card on contract-tagged spend when the contract has matched purchases", async () => {
    const detail = (await getContract("c-1")) as unknown as {
      currentSpend: number
      currentSpendSource: string
    }
    expect(detail.currentSpend).toBe(243_972)
    expect(detail.currentSpendSource).toBe("contract")
  })

  it("scopes a category term to its categories, counting the vendor's unmatched rows in them", async () => {
    cogRows.push(
      row({
        contractId: "c-1",
        category: "Biologics",
        extendedPrice: 806_162,
        transactionDate: new Date("2026-02-01"),
      }),
      row({ category: "Biologics", extendedPrice: 50_000, transactionDate: new Date("2026-02-02") }),
    )
    const detail = (await getContract("c-1")) as unknown as {
      termScopedSpend: Record<string, number>
    }
    expect(detail.termScopedSpend["term-carve"]).toBe(806_162 + 50_000)
    expect(detail.termScopedSpend["term-spend"]).toBe(1_800_000 + 806_162 + 50_000)
  })
})

describe("tier card and utilization read the open evaluation period", () => {
  const originalTerms = contractRow.terms

  afterEach(() => {
    contractRow.terms = originalTerms
  })

  it("returns a pace note only while the open period is on pace to pay nothing", async () => {
    const ladder = (first: number) =>
      [{ ...spendTerm, tiers: [spendTier(1, first, 0.1)] }] as (typeof spendTerm)[]
    const note = async () =>
      ((await getContract("c-1")) as unknown as { projectionPaceNote: string | null }).projectionPaceNote
    contractRow.terms = ladder(5_000_000)
    expect(await note()).toBeNull()
    cogRows.push(row({ vendorId: "v-other", extendedPrice: 1, transactionDate: NOW }))
    expect(await note()).toMatch(/^On pace for \$[\d,]+ by Dec 31, 2026, below the \$5,000,000 needed for a rebate\.$/)
    const past = { periodStart: new Date("2025-01-01"), periodEnd: new Date("2025-12-31") }
    vi.mocked(prisma.contractPeriod.findFirst).mockResolvedValueOnce(past as never)
    const selected = (await getContract("c-1", { periodId: "p-1" })) as unknown as { projectionPaceNote: string | null }
    expect(selected.projectionPaceNote).toBeNull()
    contractRow.terms = ladder(1_000_000)
    expect(await note()).toBeNull()
  })

  it("shows the engine's tier after a growth baseline instead of the tier qualifying spend alone reaches", async () => {
    contractRow.terms = [
      { ...spendTerm, growthOnly: true, spendBaseline: 2_000_000 } as typeof spendTerm,
      carveOutTerm,
    ]
    cogRows.push(
      row({ contractId: "c-1", extendedPrice: 1_900_000, transactionDate: new Date("2026-09-01") }),
    )
    const detail = (await getContract("c-1")) as unknown as {
      termScopedSpend: Record<string, number>
      termTierState: Record<string, TermTierState>
    }
    const qualifying = 1_800_000 + 1_900_000
    expect(detail.termScopedSpend["term-spend"]).toBe(qualifying)
    expect(detail.termTierState["term-spend"]).toEqual({
      tierSpend: qualifying - 2_000_000,
      tierAchieved: 2,
    })

    const card = termTierBasis({
      term: contractRow.terms[0]!,
      effectiveSpend: qualifying,
      tierState: detail.termTierState["term-spend"],
    })
    expect(card).toEqual({
      tierSpend: qualifying - 2_000_000,
      currentTierNumber: 2,
      growthBaselineApplied: 2_000_000,
    })
    const withoutState = termTierBasis({ term: contractRow.terms[0]!, effectiveSpend: qualifying })
    expect(withoutState.currentTierNumber).toBe(3)
  })

  it("compares a quarterly term's open-quarter matched spend with the per-quarter thresholds", async () => {
    contractRow.terms = [
      {
        ...spendTerm,
        evaluationPeriod: "quarterly",
        tiers: [spendTier(1, 0, 0.1), spendTier(2, 100_000, 0.15), spendTier(3, 400_000, 0.2)],
      },
    ]
    cogRows.push(
      row({ contractId: "c-1", extendedPrice: 150_000, transactionDate: new Date("2026-10-20") }),
    )
    const perf = await getContractPerformance("c-1")
    const u = perf.utilization!
    expect(u.basis).toEqual({
      kind: "open_period",
      evaluationPeriod: "quarterly",
      periodStart: "2026-10-01T00:00:00.000Z",
      periodEnd: expect.stringMatching(/^2026-12-31T23:59:59/),
    })
    expect(u.actualRebate).toBeCloseTo(0.15 * 150_000, 2)
    expect(u.maxPossibleRebate).toBeCloseTo(0.2 * 150_000, 2)
    expect(u.additionalSpendForMaxTier).toBeCloseTo(400_000 - 150_000, 2)
  })

  it("still renders a quarterly term's utilization at $0 before the open quarter has matched spend", async () => {
    contractRow.terms = [{ ...spendTerm, evaluationPeriod: "quarterly" }]
    const perf = await getContractPerformance("c-1")
    const u = perf.utilization!
    expect(u.basis.kind).toBe("open_period")
    expect(u.actualRebate).toBe(0)
    expect(u.maxPossibleRebate).toBe(0)
    expect(u.missedRebate).toBe(0)
    expect(perf.renewalRisk).not.toBeNull()
  })

  it("reads an annual term's open annual period instead of trailing-12 spend", async () => {
    cogRows.push(
      row({ contractId: "c-1", extendedPrice: 500_000, transactionDate: new Date("2025-12-15") }),
    )
    const perf = await getContractPerformance("c-1")
    const u = perf.utilization!
    expect(u.basis).toEqual({
      kind: "open_period",
      evaluationPeriod: "annual",
      periodStart: "2026-01-01T00:00:00.000Z",
      periodEnd: expect.stringMatching(/^2026-12-31T23:59:59/),
    })
    const openYearSpend = 243_972 + 1_556_028
    expect(u.actualRebate).toBeCloseTo(0.15 * openYearSpend, 2)
    expect(u.maxPossibleRebate).toBeCloseTo(0.2 * openYearSpend, 2)
    expect(u.additionalSpendForMaxTier).toBeCloseTo(2_000_000 - openYearSpend, 2)
  })

  it("compares a lifetime term's spend in scope to date with the lifetime thresholds", async () => {
    contractRow.terms = [{ ...spendTerm, evaluationPeriod: "lifetime" }]
    cogRows.push(
      row({ contractId: "c-1", extendedPrice: 500_000, transactionDate: new Date("2025-12-15") }),
      row({ contractId: "c-1", extendedPrice: 1_000_000, transactionDate: new Date("2023-03-01") }),
    )
    const perf = await getContractPerformance("c-1")
    const u = perf.utilization!
    expect(u.basis).toEqual({
      kind: "open_period",
      evaluationPeriod: "lifetime",
      periodStart: "2022-01-01T00:00:00.000Z",
      periodEnd: expect.stringMatching(/^2027-12-31T23:59:59/),
    })
    const lifetimeSpend = 243_972 + 1_556_028 + 3_910_000 + 2_140_000 + 500_000 + 1_000_000
    expect(u.actualRebate).toBeCloseTo(0.2 * lifetimeSpend, 2)
    expect(u.maxPossibleRebate).toBeCloseTo(0.2 * lifetimeSpend, 2)
    expect(u.additionalSpendForMaxTier).toBe(0)
  })
})

describe("utilization card reads the spend term's open-period payable, not the carve-out projection", () => {
  const carvedPricing = [{ vendorItemNo: "SKU-CARVED", carveOutPercent: 0.1 }]

  async function withCarvedPricing<T>(run: () => Promise<T>): Promise<T> {
    const { prisma } = await import("@/lib/db")
    const findMany = vi.mocked(prisma.contractPricing.findMany)
    findMany.mockImplementation((async () => carvedPricing) as unknown as typeof findMany)
    try {
      return await run()
    } finally {
      findMany.mockImplementation((async () => []) as unknown as typeof findMany)
    }
  }

  async function openPeriodFor(termId: string) {
    const { loadContractOpenPeriodProjection, openPeriodTermState, openPeriodStepForTerm } =
      await import("@/lib/contracts/open-period-projection")
    type ProjectionContract = Parameters<typeof loadContractOpenPeriodProjection>[0]
    const contract = contractRow as unknown as ProjectionContract
    const projection = await loadContractOpenPeriodProjection(contract, "fac-1", NOW, "accrual")
    const state = openPeriodTermState(projection, termId)!
    const step = openPeriodStepForTerm(contract.terms.find((t) => t.id === termId)!, state)
    return { projection, state, step }
  }

  it("shows $0 for a spend ladder whose matched spend is all carved out", async () => {
    cogRows = [
      row({
        contractId: "c-1",
        vendorItemNo: "SKU-CARVED",
        extendedPrice: 233_851.02,
        transactionDate: new Date("2026-06-15"),
      }),
    ]
    await withCarvedPricing(async () => {
      const perf = await getContractPerformance("c-1")
      const u = perf.utilization!
      const { projection, state, step } = await openPeriodFor("term-spend")

      expect(state.tierSpend).toBeCloseTo(233_851.02, 2)
      expect(state.share).toBe(0)
      expect(state.projected).toBe(0)

      expect(u.paidShare).toBe(0)
      expect(u.actualRebate).toBe(state.projected)
      expect(u.actualRebate).toBe(step.currentPayable)
      expect(u.actualRebate).not.toBeCloseTo(0.1 * 233_851.02, 2)
      expect(u.maxPossibleRebate).toBe(0)
      expect(u.missedRebate).toBe(0)
      expect(u.utilizationPct).toBe(0)
      expect(u.additionalSpendForMaxTier).toBeCloseTo(2_000_000 - 233_851.02, 2)
      expect(projection.projected).toBeGreaterThanOrEqual(u.actualRebate)
    })
  })

  it("pays the ladder on the non-carved share only, matching the open-period projection", async () => {
    cogRows = [
      row({
        contractId: "c-1",
        vendorItemNo: "SKU-CARVED",
        extendedPrice: 600_000,
        transactionDate: new Date("2026-03-15"),
      }),
      row({ contractId: "c-1", extendedPrice: 1_000_000, transactionDate: new Date("2026-06-15") }),
    ]
    await withCarvedPricing(async () => {
      const perf = await getContractPerformance("c-1")
      const u = perf.utilization!
      const { state, step } = await openPeriodFor("term-spend")

      expect(state.tierSpend).toBe(1_600_000)
      expect(state.share).toBeCloseTo(0.625, 9)
      expect(u.paidShare).toBeCloseTo(0.625, 9)
      expect(u.actualRebate).toBeCloseTo(state.projected, 2)
      expect(u.actualRebate).toBeCloseTo(step.currentPayable, 2)
      expect(u.actualRebate).toBeCloseTo(0.15 * 1_000_000, 2)
      expect(u.maxPossibleRebate).toBeCloseTo(0.2 * 1_000_000, 2)
      expect(u.missedRebate).toBeCloseTo(50_000, 2)
      expect(u.utilizationPct).toBeCloseTo(75, 6)
    })
  })

  it("equals the open-period projection when nothing is carved out", async () => {
    const perf = await getContractPerformance("c-1")
    const u = perf.utilization!
    const { state, step } = await openPeriodFor("term-spend")
    expect(u.paidShare).toBe(1)
    expect(u.actualRebate).toBeCloseTo(state.projected, 2)
    expect(u.actualRebate).toBeCloseTo(step.currentPayable, 2)
  })
})

describe("renewal risk ignores the period utilization and uses the v0 inputs", () => {
  const daysRemaining = Math.ceil(
    (contractRow.expirationDate.getTime() - NOW.getTime()) / (1000 * 60 * 60 * 24),
  )

  it("scores with compliance 50, 8-hour responsiveness and unknown utilization 50 when nothing is stored", async () => {
    cogRows.push(
      row({ contractId: "c-1", extendedPrice: 2_500_000, transactionDate: new Date("2025-06-15") }),
    )
    const perf = await getContractPerformance("c-1")
    expect(perf.renewalRisk).toEqual(
      calculateRenewalRisk({
        daysRemaining,
        compliancePct: 50,
        avgPriceVariancePct: 0,
        avgResponseTimeHours: 8,
        rebateUtilizationPct: 50,
        openIssues: 0,
      }),
    )
  })
})
