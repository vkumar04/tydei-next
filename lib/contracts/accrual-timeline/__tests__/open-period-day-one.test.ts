import { describe, expect, it } from "vitest"
import { applyEvaluationRebudget } from "@/lib/contracts/accrual-timeline/evaluation-rebudget"
import { spendWithin } from "@/lib/contracts/accrual-spend-filter"
import { openPeriodTierStep } from "@/lib/contracts/open-period-payable"
import { paidShare } from "@/lib/contracts/accrual"
import type { PerTermResult } from "@/lib/contracts/accrual-timeline/types"

type RebudgetInput = Parameters<typeof applyEvaluationRebudget>[0]

const tiers = [
  { tierNumber: 1, spendMin: 0, spendMax: null, rebateValue: 2 },
  { tierNumber: 2, spendMin: 500_000, spendMax: null, rebateValue: 3 },
]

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

function annualTerm(paidRows: { transactionDate: Date; extendedPrice: number }[]): PerTermResult {
  const rows = [
    { transactionDate: new Date("2026-03-10T00:00:00Z"), extendedPrice: 300_000 },
    { transactionDate: new Date("2026-11-10T00:00:00Z"), extendedPrice: 100_000 },
  ]
  const months = monthsBetween("2024-01", "2027-12")
  const series = months.map((m) => ({
    month: m,
    spend: m === "2026-03" ? 300_000 : m === "2026-11" ? 100_000 : 0,
  }))
  return {
    termIndex: 0,
    series,
    rows: series.map((s) => ({
      month: s.month,
      spend: s.spend,
      cumulativeSpend: 0,
      accruedAmount: 0,
      tierAchieved: 0,
      rebatePercent: 0,
    })),
    config: { tiers, method: "cumulative", evaluationPeriod: "annual" },
    spendInRange: (from: Date, to: Date) => spendWithin(rows, null, from, to),
    paidSpendInRange: (from: Date, to: Date) => spendWithin(paidRows, null, from, to),
  }
}

function rebudget(result: PerTermResult, asOf: Date) {
  applyEvaluationRebudget({
    perTermResults: [result],
    termsWithTiers: [
      { id: "t-1", effectiveStart: null, effectiveEnd: null },
    ] as unknown as RebudgetInput["termsWithTiers"],
    contract: {
      effectiveDate: new Date("2024-01-01T00:00:00Z"),
      expirationDate: new Date("2027-12-31T00:00:00Z"),
    } as unknown as RebudgetInput["contract"],
    end: new Date("2027-12-31T00:00:00Z"),
    asOf,
  })
  return result.openPeriod
}

describe("open period on day 1 of a new evaluation window", () => {
  it("treats zero qualifying spend as a full paid share", () => {
    expect(paidShare(0, 0)).toBe(1)
    expect(paidShare(100, 0)).toBe(0)
    expect(paidShare(100, 40)).toBeCloseTo(0.4, 9)
  })

  it("keeps an open period with share 1 and a positive next-tier step when the window just opened", () => {
    const state = rebudget(annualTerm([]), new Date("2027-01-01T12:00:00Z"))
    expect(state).toBeDefined()
    expect(state!.periodStart.slice(0, 10)).toBe("2027-01-01")
    expect(state!.qualifyingSpend).toBe(0)
    expect(state!.tierSpend).toBe(0)
    expect(state!.share).toBe(1)
    expect(state!.projected).toBe(0)
    const step = openPeriodTierStep(state!, tiers, "cumulative")
    expect(step.nextTier?.tierNumber).toBe(2)
    expect(step.spendGap).toBe(500_000)
    expect(step.additional).toBeCloseTo(15_000, 2)
  })

  it("still pays nothing on a fully carved window that has spend", () => {
    const state = rebudget(annualTerm([]), new Date("2026-12-15T12:00:00Z"))
    expect(state!.qualifyingSpend).toBe(400_000)
    expect(state!.share).toBe(0)
    const step = openPeriodTierStep(state!, tiers, "cumulative")
    expect(step.additional).toBe(0)
  })
})
