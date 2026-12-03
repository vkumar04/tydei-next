import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import {
  isCapitalAppliedContractType,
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

  it("treats a row without a contract type as cash", () => {
    const split = splitRebatesByCapital(
      [{ contract: null, v: 5 }, { contract: { contractType: "tie_in" }, v: 7 }],
      (rows) => rows.reduce((s, r) => s + r.v, 0),
    )
    expect(split).toEqual({ cash: 5, capitalPaydown: 7, total: 12 })
  })

  it("has every surface load the contract type and call the shared split", () => {
    const surfaces: Array<{ file: string; helper: string }> = [
      { file: "lib/actions/dashboard/kpi.ts", helper: "buildDashboardRebateSplit" },
      { file: "lib/actions/vendor-dashboard.ts", helper: "splitEarnedRebatesLifetime" },
      { file: "lib/actions/reports/overview.ts", helper: "buildReportOverview" },
      { file: "lib/actions/vendor-reports/overview.ts", helper: "buildReportOverview" },
    ]
    for (const { file, helper } of surfaces) {
      const src = readFileSync(join(ROOT, file), "utf8")
      expect(src, file).toContain(helper)
      expect(src, file).toMatch(/contract:\s*\{\s*select:\s*\{\s*contractType:\s*true\s*\}\s*\}/)
    }
    const core = readFileSync(join(ROOT, "lib/reports/overview-core.ts"), "utf8")
    expect(core).toContain("splitEarnedRebatesLifetime")
    const agg = readFileSync(join(ROOT, "lib/dashboard/rebate-agg.ts"), "utf8")
    expect(agg).toContain("splitEarnedRebatesLifetime")
  })
})
