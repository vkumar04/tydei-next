import { describe, it, expect } from "vitest"
import {
  buildAccrualWindows,
  buildWindowGrid,
  prorateThresholds,
} from "@/lib/contracts/recompute/accrual-windows"
import { buildEvaluationPeriodAccruals, type MonthlySpend } from "@/lib/contracts/accrual"
import type { TierLike } from "@/lib/rebates/calculate"

const iso = (d: Date) => d.toISOString().slice(0, 10)

const MAKO = {
  contractEffectiveDate: new Date(Date.UTC(2025, 0, 27)),
  contractExpirationDate: new Date(Date.UTC(2026, 9, 13)),
  evaluationPeriod: "annual",
}

describe("E6 — final partial period after contract end", () => {
  it("emits a stub clipped to the expiry once the contract has ended (MAKO 2025-01-27 → 2026-10-13)", () => {
    const grid = buildAccrualWindows({ ...MAKO, asOf: new Date(Date.UTC(2026, 11, 1)) })!
    expect(grid.closed).toBe(true)
    expect(grid.windows.map((w) => [iso(w.periodStart), iso(w.periodEnd), w.isStub])).toEqual([
      ["2025-01-01", "2025-12-31", false],
      ["2026-01-01", "2026-10-13", true],
    ])
    expect(grid.windows[1].coverage).toBeCloseTo(286 / 365, 10)
    expect(grid.openTail).toBeNull()
  })

  it("an in-progress period still waits for close", () => {
    const grid = buildAccrualWindows({ ...MAKO, asOf: new Date(Date.UTC(2026, 5, 1)) })!
    expect(grid.closed).toBe(false)
    expect(grid.windows.map((w) => iso(w.periodEnd))).toEqual(["2025-12-31"])
    expect(iso(grid.openTail!.periodStart)).toBe("2026-01-01")
    expect(iso(grid.openTail!.periodEnd)).toBe("2026-12-31")
  })

  it("a month-end expiry produces only full windows", () => {
    const grid = buildAccrualWindows({
      contractEffectiveDate: new Date(Date.UTC(2025, 0, 1)),
      contractExpirationDate: new Date(Date.UTC(2025, 11, 31)),
      evaluationPeriod: "quarterly",
      asOf: new Date(Date.UTC(2026, 11, 1)),
    })!
    expect(grid.windows.map((w) => [iso(w.periodEnd), w.isStub])).toEqual([
      ["2025-03-31", false],
      ["2025-06-30", false],
      ["2025-09-30", false],
      ["2025-12-31", false],
    ])
  })

  it("a term end earlier than the contract end clips the stub to the term end", () => {
    const grid = buildAccrualWindows({
      contractEffectiveDate: new Date(Date.UTC(2025, 0, 1)),
      contractExpirationDate: new Date(Date.UTC(2027, 11, 31)),
      effectiveEnd: new Date(Date.UTC(2025, 4, 15)),
      evaluationPeriod: "quarterly",
      asOf: new Date(Date.UTC(2026, 11, 1)),
    })!
    expect(grid.windows.map((w) => [iso(w.periodEnd), w.isStub])).toEqual([
      ["2025-03-31", false],
      ["2025-05-15", true],
    ])
    expect(grid.windows[1].coverage).toBeCloseTo(45 / 91, 10)
  })

  it("lifetime emits one window to a mid-month expiry once ended, and nothing while running", () => {
    const ended = buildAccrualWindows({ ...MAKO, evaluationPeriod: "lifetime", asOf: new Date(Date.UTC(2026, 11, 1)) })!
    expect(ended.windows.map((w) => [iso(w.periodStart), iso(w.periodEnd), w.coverage])).toEqual([
      ["2025-01-01", "2026-10-13", 1],
    ])
    const running = buildAccrualWindows({ ...MAKO, evaluationPeriod: "lifetime", asOf: new Date(Date.UTC(2026, 5, 1)) })!
    expect(running.windows).toEqual([])
  })

  it("prorates spend and volume thresholds by coverage", () => {
    const tiers = [
      { thresholdMin: 0, thresholdMax: 99, rebateValue: 1 },
      { thresholdMin: 100, thresholdMax: null, rebateValue: 2 },
    ]
    expect(prorateThresholds(tiers, 0.5)).toEqual([
      { thresholdMin: 0, thresholdMax: 49.5, rebateValue: 1 },
      { thresholdMin: 50, thresholdMax: null, rebateValue: 2 },
    ])
    expect(prorateThresholds(tiers, 1)).toEqual(tiers)
  })

  it("the spend writer's stub qualifies against prorated thresholds: $90,000 clears $100,000 × 286/365 = $78,356.16 → 4%", () => {
    const tiers: TierLike[] = [
      { tierNumber: 1, spendMin: 0, spendMax: 99_999.99, rebateValue: 2 },
      { tierNumber: 2, spendMin: 100_000, spendMax: null, rebateValue: 4 },
    ]
    const series: MonthlySpend[] = []
    for (let m = 1; m <= 12; m++) series.push({ month: `2025-${String(m).padStart(2, "0")}`, spend: 10_000 })
    for (let m = 1; m <= 10; m++) series.push({ month: `2026-${String(m).padStart(2, "0")}`, spend: 9_000 })
    const grid = buildAccrualWindows({ ...MAKO, asOf: new Date(Date.UTC(2026, 11, 1)) })!
    const buckets = buildEvaluationPeriodAccruals(series, tiers, "cumulative", "annual", grid.start, {
      windows: grid.windows,
    })
    expect(buckets).toHaveLength(2)
    expect(buckets[0].totalSpend).toBe(120_000)
    expect(buckets[0].rebateEarned).toBeCloseTo(4_800, 6)
    expect(buckets[1].isStub).toBe(true)
    expect(buckets[1].totalSpend).toBe(90_000)
    expect(buckets[1].tierAchieved).toBe(2)
    expect(buckets[1].rebateEarned).toBeCloseTo(3_600, 6)
    expect(buckets[1].label).toBe("2026 (to 2026-10-13)")
  })

  it("the same stub misses a tier whose prorated threshold it does not reach", () => {
    const tiers: TierLike[] = [
      { tierNumber: 1, spendMin: 0, spendMax: 99_999.99, rebateValue: 2 },
      { tierNumber: 2, spendMin: 100_000, spendMax: null, rebateValue: 4 },
    ]
    const series: MonthlySpend[] = [{ month: "2026-03", spend: 78_000 }]
    const grid = buildWindowGrid({
      start: new Date(Date.UTC(2026, 0, 1)),
      finalEnd: new Date(Date.UTC(2026, 9, 13, 23, 59, 59, 999)),
      asOf: new Date(Date.UTC(2026, 11, 1)),
      evaluationPeriod: "annual",
    })!
    const [stub] = buildEvaluationPeriodAccruals(series, tiers, "cumulative", "annual", grid.start, {
      windows: grid.windows,
    })
    expect(stub.tierAchieved).toBe(1)
    expect(stub.rebateEarned).toBeCloseTo(1_560, 6)
  })

  it("growth baselines prorate with the stub", () => {
    const tiers: TierLike[] = [{ tierNumber: 1, spendMin: 0, spendMax: null, rebateValue: 10 }]
    const series: MonthlySpend[] = [{ month: "2026-03", spend: 100_000 }]
    const grid = buildWindowGrid({
      start: new Date(Date.UTC(2026, 0, 1)),
      finalEnd: new Date(Date.UTC(2026, 5, 30, 23, 59, 59, 999)),
      asOf: new Date(Date.UTC(2026, 11, 1)),
      evaluationPeriod: "annual",
    })!
    const [stub] = buildEvaluationPeriodAccruals(series, tiers, "cumulative", "annual", grid.start, {
      windows: grid.windows,
      spendBaseline: 73_000,
      growthBased: true,
    })
    expect(stub.coverage).toBeCloseTo(181 / 365, 10)
    expect(stub.growthBaselineApplied).toBeCloseTo(36_200, 6)
    expect(stub.rebateEarned).toBeCloseTo(6_380, 6)
  })
})
