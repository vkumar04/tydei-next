import { describe, it, expect, vi, beforeEach } from "vitest"

type CogRow = {
  facilityId: string
  contractId: string | null
  vendorId: string
  matchStatus: string
  category: string
  transactionDate: Date
  extendedPrice: number
}
type PeriodRow = { contractId: string; periodEnd: Date; totalSpend: number }

let cogRows: CogRow[] = []
let periodRows: PeriodRow[] = []

type CogWhere = {
  facilityId?: string | { in: string[] }
  contractId?: string | { in: string[] }
  vendorId?: { in: string[] }
  OR?: Array<{ contractId: string | null }>
  matchStatus?: { in: string[] }
  category?: { in: string[] }
  transactionDate?: { gte?: Date; lte?: Date }
}

function cogMatches(r: CogRow, w: CogWhere): boolean {
  const fac = w.facilityId
  if (typeof fac === "string" && r.facilityId !== fac) return false
  if (fac && typeof fac !== "string" && !fac.in.includes(r.facilityId)) return false
  if (typeof w.contractId === "string" && r.contractId !== w.contractId) return false
  if (
    w.contractId &&
    typeof w.contractId !== "string" &&
    (r.contractId === null || !w.contractId.in.includes(r.contractId))
  )
    return false
  if (w.vendorId && !w.vendorId.in.includes(r.vendorId)) return false
  if (w.OR && !w.OR.some((b) => b.contractId === r.contractId)) return false
  if (w.matchStatus && !w.matchStatus.in.includes(r.matchStatus)) return false
  if (w.category && !w.category.in.includes(r.category)) return false
  if (w.transactionDate?.gte && r.transactionDate < w.transactionDate.gte) return false
  if (w.transactionDate?.lte && r.transactionDate > w.transactionDate.lte) return false
  return true
}

vi.mock("@/lib/db", () => ({
  prisma: {
    cOGRecord: {
      aggregate: vi.fn(async ({ where }: { where: CogWhere }) => ({
        _sum: {
          extendedPrice: cogRows
            .filter((x) => cogMatches(x, where))
            .reduce((sum, r) => sum + r.extendedPrice, 0),
        },
      })),
      groupBy: vi.fn(async ({ by, where }: { by: string[]; where: CogWhere }) => {
        if (by.join() === "category") {
          return [...new Set(cogRows.filter((x) => cogMatches(x, where)).map((r) => r.category))].map(
            (category) => ({ category, _count: 1 }),
          )
        }
        const byContract = by.includes("contractId")
        const byDay = by.includes("transactionDate")
        const groups = new Map<
          string,
          { contractId: string | null; transactionDate?: Date; sum: number }
        >()
        for (const r of cogRows.filter((x) => cogMatches(x, where))) {
          const day = byDay ? r.transactionDate : undefined
          const key = `${byContract ? r.contractId : ""}|${day?.toISOString() ?? ""}`
          const g = groups.get(key) ?? { contractId: r.contractId, transactionDate: day, sum: 0 }
          g.sum += r.extendedPrice
          groups.set(key, g)
        }
        return [...groups.values()].map((g) => ({
          ...(byContract ? { contractId: g.contractId } : {}),
          ...(g.transactionDate ? { transactionDate: g.transactionDate } : {}),
          _sum: { extendedPrice: g.sum },
        }))
      }),
    },
    contractPeriod: {
      groupBy: vi.fn(
        async ({ where }: { where: { contractId: { in: string[] }; periodEnd?: { gte?: Date; lte?: Date } } }) => {
          const sums = new Map<string, number>()
          for (const p of periodRows) {
            if (!where.contractId.in.includes(p.contractId)) continue
            if (where.periodEnd?.gte && p.periodEnd < where.periodEnd.gte) continue
            if (where.periodEnd?.lte && p.periodEnd > where.periodEnd.lte) continue
            sums.set(p.contractId, (sums.get(p.contractId) ?? 0) + p.totalSpend)
          }
          return [...sums.entries()].map(([contractId, totalSpend]) => ({
            contractId,
            _sum: { totalSpend },
          }))
        },
      ),
    },
  },
}))

import { loadContractsCurrentSpend } from "@/lib/contracts/contract-current-spend"
import { loadContractsTrailingEarnedRate } from "@/lib/contracts/contract-earned-rate"
import { earnedRebateRate } from "@/lib/contracts/contract-matched-spend"
import { EARNED_RATE_BASIS, earnedRateDisplay } from "@/components/contracts/contracts-compare-tab"

const ASOF = new Date("2026-12-04T12:00:00Z")
const VENDOR = { vendorId: "v-stryker", additionalVendorIds: [] as string[], terms: [] }

function cog(
  contractId: string | null,
  extendedPrice: number,
  date: string,
  overrides: Partial<CogRow> = {},
): CogRow {
  return {
    facilityId: "fac-1",
    contractId,
    vendorId: "v-stryker",
    matchStatus: contractId ? "on_contract" : "off_contract_item",
    category: "Joint Replacement",
    transactionDate: new Date(date),
    extendedPrice,
    ...overrides,
  }
}

beforeEach(() => {
  cogRows = []
  periodRows = []
})

describe("loadContractsCurrentSpend — the one 'Spend (Last 12 Months)' figure", () => {
  it("gives a contract with no matched spend its vendor's unmatched spend, never another contract's", async () => {
    cogRows = [
      cog("c-mako", 300_000, "2026-06-01"),
      cog("c-flex", 157_815.21, "2026-07-01"),
      cog(null, 50_000, "2026-08-01"),
      cog(null, 9_000, "2026-08-01", { vendorId: "v-other" }),
      cog(null, 7_000, "2025-08-01"),
    ]
    const out = await loadContractsCurrentSpend(
      [
        { id: "c-qa5", facilityId: "fac-1", contractFacilities: [], ...VENDOR },
        { id: "c-mako", facilityId: "fac-1", contractFacilities: [], ...VENDOR },
        { id: "c-flex", facilityId: "fac-1", contractFacilities: [], ...VENDOR },
      ],
      "fac-1",
      { asOf: ASOF },
    )
    expect(out.get("c-qa5")).toEqual({ currentSpend: 50_000, source: "vendor" })
    expect(out.get("c-mako")).toEqual({ currentSpend: 300_000, source: "contract" })
    expect(out.get("c-flex")).toEqual({ currentSpend: 157_815.21, source: "contract" })
  })

  it("gives $0 and source none when neither the contract nor its vendor bought anything in the window", async () => {
    cogRows = [cog("c-other", 300_000, "2026-06-01"), cog(null, 7_000, "2025-08-01")]
    const out = await loadContractsCurrentSpend(
      [{ id: "c-qa5", facilityId: "fac-1", contractFacilities: [], ...VENDOR }],
      "fac-1",
      { asOf: ASOF },
    )
    expect(out.get("c-qa5")).toEqual({ currentSpend: 0, source: "none" })
  })

  it("limits the vendor tier to the categories of a category-scoped contract", async () => {
    cogRows = [
      cog(null, 50_000, "2026-08-01"),
      cog(null, 20_000, "2026-08-01", { category: "joint replacement " }),
      cog(null, 30_000, "2026-08-01", { category: "Biologics" }),
    ]
    const out = await loadContractsCurrentSpend(
      [
        {
          id: "c-1",
          facilityId: "fac-1",
          contractFacilities: [],
          ...VENDOR,
          terms: [{ appliesTo: "specific_category", categories: ["Joint Replacement"] }],
        },
      ],
      "fac-1",
      { asOf: ASOF },
    )
    expect(out.get("c-1")).toEqual({ currentSpend: 70_000, source: "vendor" })
  })

  it("counts only on_contract and price_variance lines inside the trailing 12 months", async () => {
    cogRows = [
      cog("c-1", 100, "2026-11-01"),
      cog("c-1", 40, "2026-11-02", { matchStatus: "price_variance" }),
      cog("c-1", 999, "2026-11-03", { matchStatus: "off_contract_item" }),
      cog("c-1", 777, "2025-11-01"),
    ]
    const out = await loadContractsCurrentSpend(
      [{ id: "c-1", facilityId: "fac-1", contractFacilities: [], ...VENDOR }],
      "fac-1",
      { asOf: ASOF },
    )
    expect(out.get("c-1")?.currentSpend).toBe(140)
  })

  it("reads every participating facility of a shared contract", async () => {
    cogRows = [
      cog("c-1", 100, "2026-11-01"),
      cog("c-1", 50, "2026-11-01", { facilityId: "fac-2" }),
      cog("c-1", 25, "2026-11-01", { facilityId: "fac-3" }),
    ]
    const out = await loadContractsCurrentSpend(
      [{ id: "c-1", facilityId: "fac-1", contractFacilities: [{ facilityId: "fac-2" }], ...VENDOR }],
      "fac-1",
      { asOf: ASOF },
    )
    expect(out.get("c-1")?.currentSpend).toBe(150)
  })

  it("prefers ContractPeriod rollups when present", async () => {
    cogRows = [cog("c-1", 100, "2026-11-01")]
    periodRows = [{ contractId: "c-1", periodEnd: new Date("2026-09-30"), totalSpend: 900 }]
    const out = await loadContractsCurrentSpend(
      [{ id: "c-1", facilityId: "fac-1", contractFacilities: [], ...VENDOR }],
      "fac-1",
      { asOf: ASOF },
    )
    expect(out.get("c-1")).toEqual({ currentSpend: 900, source: "periods" })
  })
})

describe("loadContractsTrailingEarnedRate — the vendor portal's earned-rate basis", () => {
  const rebates = [
    {
      payPeriodStart: new Date("2026-07-01T00:00:00Z"),
      payPeriodEnd: new Date("2026-09-30T00:00:00Z"),
      rebateEarned: 3_000,
    },
    {
      payPeriodStart: new Date("2023-01-01T00:00:00Z"),
      payPeriodEnd: new Date("2023-12-31T00:00:00Z"),
      rebateEarned: 500_000,
    },
  ]

  it("divides rebates earned in the last 12 months by the vendor's spend in scope inside their own pay periods", async () => {
    cogRows = [
      cog("c-1", 60_000, "2026-08-15"),
      cog(null, 20_000, "2026-08-16"),
      cog("c-1", 40_000, "2026-11-15"),
      cog("c-other", 1_000_000, "2026-08-15"),
      cog(null, 500_000, "2026-08-15", { vendorId: "v-other" }),
    ]
    const out = await loadContractsTrailingEarnedRate(
      [{ id: "c-1", facilityId: "fac-1", contractFacilities: [], ...VENDOR, rebates }],
      "fac-1",
      ASOF,
    )
    const basis = out.get("c-1")!
    expect(basis.rebateEarned).toBe(3_000)
    expect(basis.periodSpend).toBe(80_000)
    expect(basis.ratePct).toBeCloseTo(3.75, 10)

    const windowStart = new Date(ASOF)
    windowStart.setMonth(windowStart.getMonth() - 12)
    const vendorBasis = earnedRebateRate(
      rebates,
      [
        { day: new Date("2026-08-15"), spend: 60_000 },
        { day: new Date("2026-08-16"), spend: 20_000 },
      ],
      windowStart,
      ASOF,
    )
    expect(basis).toEqual(vendorBasis)
  })

  it("divides a carve-out-only contract by its carve-out basis: matched rows only", async () => {
    cogRows = [
      cog("c-1", 60_000, "2026-08-15"),
      cog(null, 20_000, "2026-08-16"),
      cog("c-1", 40_000, "2026-11-15"),
      cog("c-other", 1_000_000, "2026-08-15"),
    ]
    const carveOnly = [{ termType: "carve_out", appliesTo: "all_products", categories: [] }]
    const out = await loadContractsTrailingEarnedRate(
      [{ id: "c-1", facilityId: "fac-1", contractFacilities: [], ...VENDOR, terms: carveOnly, rebates }],
      "fac-1",
      ASOF,
    )
    const basis = out.get("c-1")!
    expect(basis.periodSpend).toBe(60_000)
    expect(basis.ratePct).toBeCloseTo(5, 10)

    const mixed = await loadContractsTrailingEarnedRate(
      [
        {
          id: "c-1",
          facilityId: "fac-1",
          contractFacilities: [],
          ...VENDOR,
          terms: [...carveOnly, { termType: "spend_rebate", appliesTo: "all_products", categories: [] }],
          rebates,
        },
      ],
      "fac-1",
      ASOF,
    )
    expect(mixed.get("c-1")!.periodSpend).toBe(80_000)
  })

  it("names both denominators in the Compare label", () => {
    expect(EARNED_RATE_BASIS).toMatch(/only term is a carve-out/)
    expect(EARNED_RATE_BASIS).toMatch(/purchases matched to the contract/)
    expect(EARNED_RATE_BASIS).toMatch(/vendor's purchases in the contract's categories/)
  })

  it("never divides a lifetime rebate by a trailing spend, so the rate stays bounded", async () => {
    cogRows = [cog("c-1", 1_000, "2026-08-15")]
    const out = await loadContractsTrailingEarnedRate(
      [{ id: "c-1", facilityId: "fac-1", contractFacilities: [], ...VENDOR, rebates }],
      "fac-1",
      ASOF,
    )
    expect(out.get("c-1")?.rebateEarned).toBe(3_000)
    expect(out.get("c-1")?.rebateEarned).not.toBe(503_000)
  })

  it("is null when nothing was earned in the window", async () => {
    cogRows = [cog("c-1", 1_000, "2026-08-15")]
    const out = await loadContractsTrailingEarnedRate(
      [{ id: "c-1", facilityId: "fac-1", contractFacilities: [], ...VENDOR, rebates: [rebates[1]] }],
      "fac-1",
      ASOF,
    )
    expect(out.get("c-1")?.ratePct).toBeNull()
    expect(earnedRateDisplay(out.get("c-1")?.ratePct).text).toBe("—")
  })
})

describe("earnedRateDisplay — colour bands keep their thresholds", () => {
  it.each([
    [7.5, "7.50%", "text-green-600"],
    [5, "5.00%", "text-green-600"],
    [4.99, "4.99%", "text-blue-600"],
    [2, "2.00%", "text-blue-600"],
    [1.99, "1.99%", "text-muted-foreground"],
    [0, "0.00%", "text-muted-foreground"],
  ])("%s%%", (rate, text, cls) => {
    const d = earnedRateDisplay(rate)
    expect(d.text).toBe(text)
    expect(d.className).toContain(cls)
  })
})
