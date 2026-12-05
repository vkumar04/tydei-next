import { describe, expect, it } from "vitest"
import { applyEvaluationRebudget } from "@/lib/contracts/accrual-timeline/evaluation-rebudget"
import {
  anchoredPeriodKeyForEval,
  evaluationAnchorMonth,
} from "@/lib/contracts/accrual-timeline/month-buckets"
import { spendWithin } from "@/lib/contracts/accrual-spend-filter"
import type { PerTermResult } from "@/lib/contracts/accrual-timeline/types"

type RebudgetInput = Parameters<typeof applyEvaluationRebudget>[0]

const tiers = [
  { tierNumber: 1, spendMin: 0, spendMax: null, rebateValue: 2 },
  { tierNumber: 2, spendMin: 500_000, spendMax: null, rebateValue: 4 },
  { tierNumber: 3, spendMin: 1_000_000, spendMax: null, rebateValue: 6 },
]

const SPEND: Record<string, number> = {
  "2025-11": 184_200,
  "2026-06": 501_250,
  "2026-10": 97_545,
  "2026-11": 117_023,
  "2026-12": 9_150,
}

function monthsBetween(from: string, to: string): string[] {
  const out: string[] = []
  const cursor = new Date(`${from}-01T00:00:00Z`)
  const end = new Date(`${to}-01T00:00:00Z`)
  while (cursor.getTime() <= end.getTime()) {
    out.push(`${cursor.getUTCFullYear()}-${String(cursor.getUTCMonth() + 1).padStart(2, "0")}`)
    cursor.setUTCMonth(cursor.getUTCMonth() + 1)
  }
  return out
}

function octoberAnnualTerm(): PerTermResult {
  const cogRows = Object.entries(SPEND).map(([m, v]) => ({
    transactionDate: new Date(`${m}-10T00:00:00Z`),
    extendedPrice: v,
  }))
  const series = monthsBetween("2025-10", "2026-12").map((m) => ({
    month: m,
    spend: SPEND[m] ?? 0,
  }))
  let calendarCumulative = 0
  return {
    termIndex: 0,
    series,
    rows: series.map((s) => {
      if (s.month.endsWith("-01")) calendarCumulative = 0
      calendarCumulative += s.spend
      const calendarTier =
        calendarCumulative <= 0 ? 0 : calendarCumulative >= 500_000 ? 2 : 1
      return {
        month: s.month,
        spend: s.spend,
        cumulativeSpend: calendarCumulative,
        accruedAmount: 0,
        tierAchieved: calendarTier,
        rebatePercent: calendarTier === 0 ? 0 : calendarTier === 2 ? 4 : 2,
      }
    }),
    config: { tiers, method: "cumulative", evaluationPeriod: "annual" },
    spendInRange: (from: Date, to: Date) => spendWithin(cogRows, null, from, to),
  }
}

function rebudget(result: PerTermResult) {
  applyEvaluationRebudget({
    perTermResults: [result],
    termsWithTiers: [
      { id: "t-1", effectiveStart: null, effectiveEnd: null },
    ] as unknown as RebudgetInput["termsWithTiers"],
    contract: {
      effectiveDate: new Date("2025-10-01T00:00:00Z"),
      expirationDate: new Date("2028-10-01T00:00:00Z"),
    } as unknown as RebudgetInput["contract"],
    end: new Date("2026-12-15T00:00:00Z"),
    asOf: new Date("2026-12-15T12:00:00Z"),
  })
  return new Map(result.rows.map((r) => [r.month, r]))
}

describe("accrual rows show the tier of the engine's anchored evaluation period (rc-4 4b)", () => {
  it("resets the row tier at the anchored boundary, not on Jan 1", () => {
    const rows = rebudget(octoberAnnualTerm())
    expect(rows.get("2026-06")?.tierAchieved).toBe(2)
    expect(rows.get("2026-09")?.tierAchieved).toBe(2)
    expect(rows.get("2026-09")?.accruedAmount).toBeCloseTo(685_450 * 0.04, 2)
    expect(rows.get("2026-10")?.tierAchieved).toBe(1)
    expect(rows.get("2026-10")?.rebatePercent).toBe(2)
    expect(rows.get("2026-11")?.tierAchieved).toBe(1)
    expect(rows.get("2026-12")?.tierAchieved).toBe(1)
    expect(rows.get("2026-12")?.accruedAmount).toBeCloseTo(223_718 * 0.02, 2)
  })

  it("leaves a month with no spend yet in its evaluation period on no tier", () => {
    const rows = rebudget(octoberAnnualTerm())
    expect(rows.get("2025-10")?.tierAchieved).toBe(0)
    expect(rows.get("2025-10")?.rebatePercent).toBe(0)
    expect(rows.get("2025-11")?.tierAchieved).toBe(1)
    expect(rows.get("2025-12")?.tierAchieved).toBe(1)
  })

  it("reads the running spend from the monthly series for whole months", () => {
    const result = octoberAnnualTerm()
    const base = result.spendInRange
    let calls = 0
    result.spendInRange = (from: Date, to: Date) => {
      calls += 1
      return base ? base(from, to) : 0
    }
    const withoutCounting = rebudget(octoberAnnualTerm())
    const counted = rebudget(result)
    for (const [month, row] of withoutCounting) {
      expect(counted.get(month)?.tierAchieved).toBe(row.tierAchieved)
    }
    expect(calls).toBeLessThan(result.rows.length)
  })

  it("leaves the earned and projected amounts where the engine put them", () => {
    const result = octoberAnnualTerm()
    rebudget(result)
    const accrued = result.rows.reduce((s, r) => s + r.accruedAmount, 0)
    expect(accrued).toBeCloseTo(685_450 * 0.04 + 223_718 * 0.02, 2)
    expect(result.openPeriod?.tierAchieved).toBe(1)
  })

  it("keys cumulative and subtotal periods on the same anchored grid", () => {
    const anchor = evaluationAnchorMonth("annual", [new Date("2025-10-01T00:00:00Z")])
    expect(anchor).not.toBeNull()
    expect(anchoredPeriodKeyForEval("2025-10", "annual", anchor)).toBe("Oct 2025 – Sep 2026")
    expect(anchoredPeriodKeyForEval("2026-09", "annual", anchor)).toBe("Oct 2025 – Sep 2026")
    expect(anchoredPeriodKeyForEval("2026-10", "annual", anchor)).toBe("Oct 2026 – Sep 2027")
    expect(anchoredPeriodKeyForEval("2025-09", "annual", anchor)).toBe("Oct 2024 – Sep 2025")
    const q = evaluationAnchorMonth("quarterly", [new Date("2025-11-15T00:00:00Z")])
    expect(anchoredPeriodKeyForEval("2026-01", "quarterly", q)).toBe("Nov 2025 – Jan 2026")
  })

  it("keeps the calendar keys when the period starts on a calendar boundary", () => {
    expect(evaluationAnchorMonth("annual", [new Date("2026-01-01T00:00:00Z")])).toBeNull()
    expect(evaluationAnchorMonth("quarterly", [new Date("2025-10-01T00:00:00Z")])).toBeNull()
    expect(anchoredPeriodKeyForEval("2026-05", "annual", null)).toBe("2026")
    expect(anchoredPeriodKeyForEval("2026-05", "quarterly", null)).toBe("2026-Q2")
  })

  it("falls back to calendar keys when terms are anchored on different months", () => {
    expect(
      evaluationAnchorMonth("annual", [
        new Date("2025-10-01T00:00:00Z"),
        new Date("2025-07-01T00:00:00Z"),
      ]),
    ).toBeNull()
  })
})
