import { describe, it, expect, vi, beforeEach } from "vitest"

const db = vi.hoisted(() => ({
  contract: null as Record<string, unknown> | null,
  siblings: [] as Array<Record<string, unknown>>,
  rebateWhere: [] as unknown[],
}))

vi.mock("@/lib/db", () => ({
  prisma: {
    contract: { findFirst: vi.fn(async () => db.contract) },
    rebate: {
      findMany: vi.fn(async (args: { where: unknown }) => {
        db.rebateWhere.push(args.where)
        return db.siblings
      }),
    },
    cOGRecord: { aggregate: vi.fn(async () => ({ _sum: { extendedPrice: 0 } })) },
    contractPeriod: { aggregate: vi.fn(async () => ({ _sum: { totalSpend: 0 } })) },
    contractPricing: { aggregate: vi.fn(async () => ({ _avg: { carveOutPercent: null } })) },
  },
}))
vi.mock("@/lib/actions/auth", () => ({
  requireFacility: vi.fn(async () => ({ facility: { id: "fac-1" }, user: { id: "u-1" } })),
}))
import { readFileSync } from "node:fs"
import { join } from "node:path"
import {
  TIE_IN_CAPITAL_TARGET_NOT_LOADED,
  attachTieInCapitalTargets,
  isCapitalAppliedContract,
  isCapitalAppliedContractType,
  loadTieInCapitalTargets,
  splitCollectedRebates,
  splitEarnedRebatesLifetime,
  splitRebatesByCapital,
  sumRebateAppliedToCapital,
} from "@/lib/contracts/rebate-capital-filter"
import {
  sumEarnedRebatesLifetime,
  sumEarnedRebatesYTD,
} from "@/lib/contracts/rebate-earned-filter"
import {
  sumCollectedOnRebatesEarnedInWindow,
  sumCollectedRebates,
  sumCollectedRebatesInWindow,
} from "@/lib/contracts/rebate-collected-filter"
import { getPeriodRangeStart } from "@/lib/dates/period-range"
import {
  buildDashboardRebateSplit,
  dashboardRebateAggFromSplit,
} from "@/lib/dashboard/rebate-agg"
import { buildReportOverview } from "@/lib/reports/overview-core"
import { getContractCapitalSchedule } from "@/lib/actions/contracts/tie-in"
import { tieInSiblingContractWhere } from "@/lib/contracts/tie-in-capital-link"

const TODAY = new Date("2026-12-03T12:00:00Z")
const ROOT = join(import.meta.dirname, "..", "..", "..", "..")

type Row = {
  contractId: string
  contract: { contractType: string }
  rebateEarned: number
  rebateCollected: number
  payPeriodEnd: Date
  collectionDate: Date | null
}

function row(
  contractId: string,
  contractType: string,
  rebateEarned: number,
  payPeriodEnd: string,
  collected: { amount: number; on: string } | null,
): Row {
  return {
    contractId,
    contract: { contractType },
    rebateEarned,
    rebateCollected: collected?.amount ?? 0,
    payPeriodEnd: new Date(payPeriodEnd),
    collectionDate: collected ? new Date(collected.on) : null,
  }
}

const FIXTURE: Row[] = [
  row("c-usage-1", "usage", 400_000, "2025-12-31", { amount: 287_408, on: "2026-02-10" }),
  row("c-usage-1", "usage", 10_638.52, "2026-06-30", null),
  row("c-usage-2", "usage", 39_101.84, "2025-06-30", null),
  row("c-usage-2", "usage", 5_000, "2027-03-31", null),
  row("c-flex", "tie_in", 300_000, "2025-07-05", { amount: 300_000, on: "2025-07-05" }),
  row("c-flex", "tie_in", 23_013.51, "2026-07-05", { amount: 23_013.51, on: "2026-07-05" }),
  row("c-mako", "tie_in", 295_962.11, "2024-12-31", { amount: 295_962.11, on: "2024-12-31" }),
  row("c-cap", "capital", 1_000, "2026-03-31", { amount: 1_000, on: "2026-04-15" }),
]

describe("cash rebates vs capital paydown split", () => {
  it("classifies exactly the contract types sumRebateAppliedToCapital applies to capital", () => {
    for (const type of ["usage", "capital", "service", "tie_in", "grouped", "pricing_only", null]) {
      const applied = sumRebateAppliedToCapital(
        [{ collectionDate: new Date("2026-01-01"), rebateCollected: 10 }],
        type,
      )
      expect(applied > 0).toBe(isCapitalAppliedContractType(type))
    }
  })

  it("always sums to the combined total", () => {
    const earned = splitEarnedRebatesLifetime(FIXTURE, TODAY)
    expect(earned.cash + earned.capitalPaydown).toBeCloseTo(earned.total, 6)
    expect(earned.total).toBeCloseTo(sumEarnedRebatesLifetime(FIXTURE, TODAY), 6)
    expect(earned.cash).toBeCloseTo(449_740.36, 2)
    expect(earned.capitalPaydown).toBeCloseTo(619_975.62, 2)

    const collected = splitCollectedRebates(FIXTURE)
    expect(collected.cash + collected.capitalPaydown).toBeCloseTo(collected.total, 6)
    expect(collected.total).toBeCloseTo(sumCollectedRebates(FIXTURE), 6)
  })

  it("puts in capital paydown what each contract's capital schedule counts as applied", () => {
    const byContract = new Map<string, Row[]>()
    for (const r of FIXTURE) {
      byContract.set(r.contractId, [...(byContract.get(r.contractId) ?? []), r])
    }
    let applied = 0
    for (const rows of byContract.values()) {
      applied += sumRebateAppliedToCapital(rows, rows[0]!.contract.contractType)
    }
    expect(splitCollectedRebates(FIXTURE).capitalPaydown).toBeCloseTo(applied, 6)
  })

  it("leaves the facility dashboard's combined figures equal to the canonical reducers", () => {
    const split = buildDashboardRebateSplit(FIXTURE, TODAY)
    const ytdStart = getPeriodRangeStart("ytd", TODAY)
    expect(dashboardRebateAggFromSplit(split)).toEqual({
      earnedYTD: sumEarnedRebatesYTD(FIXTURE, TODAY),
      collectedYTD: sumCollectedRebatesInWindow(FIXTURE, ytdStart, TODAY),
      collectedOfEarnedYTD: sumCollectedOnRebatesEarnedInWindow(FIXTURE, ytdStart, TODAY),
      earnedLifetime: sumEarnedRebatesLifetime(FIXTURE, TODAY),
      collectedLifetime: sumCollectedRebates(FIXTURE),
      collectedOfEarnedLifetime: sumCollectedOnRebatesEarnedInWindow(FIXTURE, null, TODAY),
    })
    for (const figure of Object.values(split)) {
      expect(figure.cash + figure.capitalPaydown).toBeCloseTo(figure.total, 6)
    }
    expect(split.earnedYTD.cash).toBeCloseTo(10_638.52, 2)
    expect(split.earnedYTD.capitalPaydown).toBeCloseTo(24_013.51, 2)
    expect(split.collectedYTD.cash).toBeCloseTo(287_408, 2)
  })

  it("splits the same way on the facility dashboard, the vendor dashboard and the reports overview", () => {
    const facility = buildDashboardRebateSplit(FIXTURE, TODAY).earnedLifetime
    const vendor = splitEarnedRebatesLifetime(FIXTURE, TODAY)
    const reports = buildReportOverview({
      contractRows: [],
      cogRows: [],
      rebateRows: FIXTURE,
      referenceDate: TODAY,
    }).stats

    expect(vendor).toEqual(facility)
    expect(reports.rebateSplit).toEqual(facility)
    expect(reports.totalRebates).toBe(facility.total)
  })

  it("counts a usage contract linked to a capital contract as capital paydown, as the capital schedule does", () => {
    const target = { id: "c-capital", vendorId: "v-1", facilityId: "fac-1" }
    const linked = [
      {
        contract: {
          contractType: "usage",
          tieInCapitalContractId: "c-capital",
          vendorId: "v-1",
          facilityId: "fac-1",
          tieInCapitalTarget: target,
        },
        payPeriodEnd: new Date("2026-03-31"),
        rebateEarned: 900,
        collectionDate: new Date("2026-04-10"),
        rebateCollected: 700,
      },
      {
        contract: { contractType: "usage", tieInCapitalContractId: null, vendorId: "v-1", facilityId: "fac-1" },
        payPeriodEnd: new Date("2026-03-31"),
        rebateEarned: 100,
        collectionDate: new Date("2026-04-10"),
        rebateCollected: 100,
      },
    ]
    expect(isCapitalAppliedContract(linked[0]!.contract)).toBe(true)
    expect(isCapitalAppliedContract(linked[1]!.contract)).toBe(false)
    const scheduleApplied = sumRebateAppliedToCapital(
      linked.filter((r) => r.contract.tieInCapitalContractId === "c-capital"),
      "tie_in",
    )
    const collected = splitCollectedRebates(linked)
    expect(collected.capitalPaydown).toBe(scheduleApplied)
    expect(collected).toEqual({ cash: 100, capitalPaydown: 700, total: 800 })
    expect(splitEarnedRebatesLifetime(linked, TODAY)).toEqual({
      cash: 100,
      capitalPaydown: 900,
      total: 1000,
    })
  })

  it("counts a link stranded by a vendor change, or pointing at another facility, as cash on the split and off the schedule", () => {
    const target = { id: "c-capital", vendorId: "v-1", facilityId: "fac-1" }
    const rows = [
      { id: "ok", vendorId: "v-1", facilityId: "fac-1" },
      { id: "stranded-vendor", vendorId: "v-2", facilityId: "fac-1" },
      { id: "other-facility", vendorId: "v-1", facilityId: "fac-2" },
    ].map((c) => ({
      contractId: c.id,
      contract: { contractType: "usage", tieInCapitalContractId: "c-capital", vendorId: c.vendorId, facilityId: c.facilityId },
      collectionDate: new Date("2026-04-10"),
      rebateCollected: 100,
    }))
    const attached = attachTieInCapitalTargets(rows, [target])
    expect(splitCollectedRebates(attached)).toEqual({ cash: 200, capitalPaydown: 100, total: 300 })
    const where = tieInSiblingContractWhere(target)
    const onSchedule = rows.filter(
      (r) =>
        r.contract.tieInCapitalContractId === (where as { tieInCapitalContractId: string }).tieInCapitalContractId &&
        r.contract.vendorId === (where as { vendorId: string }).vendorId &&
        r.contract.facilityId === (where as { facilityId: string }).facilityId,
    )
    expect(onSchedule.map((r) => r.contractId)).toEqual(
      attached.filter((r) => isCapitalAppliedContract(r.contract)).map((r) => r.contractId),
    )
    expect(isCapitalAppliedContract({ ...rows[0]!.contract, tieInCapitalTarget: null })).toBe(false)
  })

  it("refuses to classify a linked row whose capital target was never loaded", () => {
    expect(() =>
      isCapitalAppliedContract({ contractType: "usage", tieInCapitalContractId: "c-capital", vendorId: "v-1", facilityId: "fac-1" }),
    ).toThrow(TIE_IN_CAPITAL_TARGET_NOT_LOADED)
  })

  it("loads capital targets only for linked rows that are not themselves capital-applied", async () => {
    const findMany = vi.fn(async () => [{ id: "c-capital", vendorId: "v-2", facilityId: "fac-1" }])
    const rows = await loadTieInCapitalTargets({ contract: { findMany } }, [
      { contract: { contractType: "usage", tieInCapitalContractId: "c-capital", vendorId: "v-1", facilityId: "fac-1" } },
      { contract: { contractType: "tie_in", tieInCapitalContractId: "c-other", vendorId: "v-1", facilityId: "fac-1" } },
      { contract: { contractType: "usage", tieInCapitalContractId: null } },
    ])
    expect(findMany).toHaveBeenCalledWith({
      where: { id: { in: ["c-capital"] } },
      select: { id: true, vendorId: true, facilityId: true },
    })
    expect(rows.map((r) => isCapitalAppliedContract(r.contract))).toEqual([false, true, false])
  })

  it("reads sibling rebates into the capital schedule by the same link the split uses", () => {
    const link = readFileSync(join(ROOT, "lib/contracts/tie-in-capital-link.ts"), "utf8")
    expect(link).toContain("tieInCapitalContractId: capital.id")
    expect(link).toContain("facilityId: capital.facilityId")
    expect(link).toContain("vendorId: capital.vendorId")
    for (const file of ["lib/actions/contracts/tie-in.ts", "lib/actions/vendor-reports/report-data.ts"]) {
      const src = readFileSync(join(ROOT, file), "utf8")
      expect(src).toContain("tieInSiblingContractWhere(contract)")
      expect(src).not.toMatch(/tieInCapitalContractId:\s*contract\.id/)
    }
    const filter = readFileSync(join(ROOT, "lib/contracts/rebate-capital-filter.ts"), "utf8")
    expect(filter).toContain("contract.tieInCapitalContractId")
    expect(filter).toContain("tieInCapitalContractId: true")
    expect(filter).toContain("target.vendorId === contract.vendorId")
  })

  it("treats a row without a contract type as cash", () => {
    const split = splitRebatesByCapital(
      [{ contract: null, v: 5 }, { contract: { contractType: "tie_in" }, v: 7 }],
      (rows) => rows.reduce((s, r) => s + r.v, 0),
    )
    expect(split).toEqual({ cash: 5, capitalPaydown: 7, total: 12 })
  })

  it("has every surface load the contract type and call the shared split", () => {
    const surfaces: Array<{ file: string; helper: string }> = [
      { file: "lib/dashboard/kpi-summary.ts", helper: "buildDashboardRebateSplit" },
      { file: "lib/actions/vendor-dashboard.ts", helper: "splitEarnedRebatesLifetime" },
      { file: "lib/actions/reports/overview.ts", helper: "buildReportOverview" },
      { file: "lib/actions/vendor-reports/overview.ts", helper: "buildReportOverview" },
    ]
    for (const { file, helper } of surfaces) {
      const src = readFileSync(join(ROOT, file), "utf8")
      expect(src).toContain(helper)
      expect(src).toContain("contract: { select: CAPITAL_SPLIT_CONTRACT_SELECT }")
      expect(src).toContain("loadTieInCapitalTargets(prisma, rows)")
    }
    const core = readFileSync(join(ROOT, "lib/reports/overview-core.ts"), "utf8")
    expect(core).toContain("splitEarnedRebatesLifetime")
    const agg = readFileSync(join(ROOT, "lib/dashboard/rebate-agg.ts"), "utf8")
    expect(agg).toContain("splitEarnedRebatesLifetime")
  })

  it("gives the contract header the canonical split, even after the financed principal is paid off", () => {
    const financedPrincipal = 250_000
    const flexRows = FIXTURE.filter((r) => r.contractId === "c-flex")
    const header = splitCollectedRebates(flexRows)
    expect(sumCollectedRebates(flexRows)).toBeGreaterThan(financedPrincipal)
    expect(header).toEqual({ cash: 0, capitalPaydown: 323_013.51, total: 323_013.51 })
    const portfolio = splitCollectedRebates(FIXTURE)
    let headerCapital = 0
    let headerCash = 0
    for (const id of new Set(FIXTURE.map((r) => r.contractId))) {
      const rows = FIXTURE.filter((r) => r.contractId === id)
      if (!isCapitalAppliedContract(rows[0]!.contract)) continue
      const s = splitCollectedRebates(rows)
      headerCapital += s.capitalPaydown
      headerCash += s.cash
    }
    expect(headerCash).toBe(0)
    expect(headerCapital).toBeCloseTo(portfolio.capitalPaydown, 6)
  })

  describe("the contract header's capital schedule", () => {
    const lineItem = (contractTotal: number) => ({
      id: "cli-1",
      description: "Equipment",
      itemNumber: null,
      serialNumber: null,
      contractTotal,
      initialSales: 0,
      interestRate: 0,
      termMonths: 24,
      paymentType: "fixed",
      paymentCadence: "quarterly",
    })
    const contract = (over: Record<string, unknown>) => ({
      id: "c-flex",
      name: "Flex",
      contractType: "tie_in",
      tieInCapitalContractId: null,
      vendorId: "v-1",
      effectiveDate: new Date("2025-01-01T00:00:00Z"),
      facilityId: "fac-1",
      contractFacilities: [],
      amortizationShape: "symmetrical",
      performancePeriod: null,
      rebatePayPeriod: null,
      amortizationRows: [],
      capitalLineItems: [lineItem(250_000)],
      totalValue: 250_000,
      payments: [],
      creditEntries: [],
      rebates: FIXTURE.filter((r) => r.contractId === "c-flex").map((r) => ({
        collectionDate: r.collectionDate,
        rebateCollected: r.rebateCollected,
      })),
      terms: [],
      ...over,
    })

    beforeEach(() => {
      db.siblings = []
      db.rebateWhere = []
    })

    it("splits a tie-in's collected rebates the canonical way, even past the financed principal", async () => {
      db.contract = contract({})
      const result = await getContractCapitalSchedule("c-flex")
      const flexRows = FIXTURE.filter((r) => r.contractId === "c-flex")
      expect(result.financedPrincipal).toBe(250_000)
      expect(sumCollectedRebates(flexRows)).toBeGreaterThan(result.financedPrincipal)
      expect(result.rebateCapitalSplit).toEqual(splitCollectedRebates(flexRows))
      expect(result.rebateCapitalSplit).toEqual({
        cash: 0,
        capitalPaydown: 323_013.51,
        total: 323_013.51,
      })
      expect(result.rebateAppliedToCapital).toBe(result.rebateCapitalSplit.capitalPaydown)
    })

    it("counts a capital contract's own and linked contracts' rebates as capital paydown, like the dashboard", async () => {
      db.contract = contract({
        id: "c-cap",
        contractType: "capital",
        rebates: [{ collectionDate: new Date("2026-04-15T00:00:00Z"), rebateCollected: 1_000 }],
      })
      db.siblings = [
        {
          collectionDate: new Date("2026-05-10T00:00:00Z"),
          rebateCollected: 700,
          contract: { contractType: "usage", tieInCapitalContractId: "c-cap", vendorId: "v-1", facilityId: "fac-1" },
        },
      ]
      const result = await getContractCapitalSchedule("c-cap")
      const dashboard = splitCollectedRebates([
        { contract: { contractType: "capital" }, collectionDate: new Date(), rebateCollected: 1_000 },
        {
          contract: {
            contractType: "usage",
            tieInCapitalContractId: "c-cap",
            vendorId: "v-1",
            facilityId: "fac-1",
            tieInCapitalTarget: { id: "c-cap", vendorId: "v-1", facilityId: "fac-1" },
          },
          collectionDate: new Date(),
          rebateCollected: 700,
        },
      ])
      expect(result.rebateCapitalSplit).toEqual(dashboard)
      expect(result.rebateCapitalSplit).toEqual({ cash: 0, capitalPaydown: 1_700, total: 1_700 })
      expect(db.rebateWhere[0]).toEqual({
        contract: { tieInCapitalContractId: "c-cap", facilityId: "fac-1", vendorId: "v-1" },
      })
    })

    it("returns no split for a contract without a capital schedule", async () => {
      db.contract = contract({ contractType: "usage", capitalLineItems: [], totalValue: 0 })
      const result = await getContractCapitalSchedule("c-flex")
      expect(result.rebateCapitalSplit).toEqual({ cash: 0, capitalPaydown: 0, total: 0 })
    })
  })
})
