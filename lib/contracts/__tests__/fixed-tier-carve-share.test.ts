import { describe, it, expect } from "vitest"
import {
  buildEvaluationPeriodAccruals,
  buildWindowedMonthlyAccruals,
  payableTierRebate,
} from "@/lib/contracts/accrual"
import type { TierLike } from "@/lib/rebates/calculate"
import type { AccrualWindow } from "@/lib/contracts/recompute/accrual-windows"
import {
  computeVolumeTierRebate,
  normalizeVolumeTiers,
} from "@/lib/contracts/recompute/volume-tier-math"

const window: AccrualWindow = {
  periodStart: new Date("2025-01-01T00:00:00Z"),
  periodEnd: new Date("2025-12-31T23:59:59.999Z"),
  coverage: 1,
  isStub: false,
}

const fixedLadder: TierLike[] = [
  { tierNumber: 1, tierName: null, spendMin: 0, spendMax: null, rebateValue: 0, fixedRebateAmount: null },
  { tierNumber: 2, tierName: null, spendMin: 50_000, spendMax: null, rebateValue: 0, fixedRebateAmount: 10_000 },
]

const percentLadder: TierLike[] = [
  { tierNumber: 1, tierName: null, spendMin: 0, spendMax: null, rebateValue: 2 },
  { tierNumber: 2, tierName: null, spendMin: 50_000, spendMax: null, rebateValue: 5 },
]

const evaluate = (tiers: TierLike[], method: "cumulative" | "marginal") =>
  buildEvaluationPeriodAccruals([], tiers, method, "annual", window.periodStart, {
    windows: [window],
    spendForWindow: () => 80_000,
    paidSpendForWindow: () => 20_000,
  })[0]

describe("fixed-rebate tiers pay in full regardless of the carved share", () => {
  it("a spend term's fixed tier pays its full amount when only a quarter of spend is non-carved", () => {
    expect(evaluate(fixedLadder, "cumulative").rebateEarned).toBeCloseTo(10_000, 2)
  })

  it("a percent tier still pays only on non-carved spend", () => {
    expect(evaluate(percentLadder, "cumulative").rebateEarned).toBeCloseTo(0.05 * 20_000, 2)
  })

  it("a marginal ladder pays fixed brackets in full and scales percent brackets", () => {
    const mixed: TierLike[] = [
      { tierNumber: 1, tierName: null, spendMin: 0, spendMax: 50_000, rebateValue: 2 },
      { tierNumber: 2, tierName: null, spendMin: 50_000, spendMax: null, rebateValue: 0, fixedRebateAmount: 10_000 },
    ]
    const share = 20_000 / 80_000
    expect(evaluate(mixed, "marginal").rebateEarned).toBeCloseTo(10_000 + 0.02 * 50_000 * share, 2)
  })

  it("monthly-evaluated fixed tiers pay in full", () => {
    const monthly: TierLike[] = [
      { tierNumber: 1, tierName: null, spendMin: 5_000, spendMax: null, rebateValue: 0, fixedRebateAmount: 750 },
    ]
    const [row] = buildWindowedMonthlyAccruals(
      [{ ...window, periodEnd: new Date("2025-01-31T23:59:59.999Z") }],
      { qualifying: () => 8_000, paying: () => 2_000 },
      monthly,
      "cumulative",
    )
    expect(row.accruedAmount).toBeCloseTo(750, 2)
  })

  it("payableTierRebate leaves a full share untouched", () => {
    expect(
      payableTierRebate({
        earned: 123,
        tiers: percentLadder,
        method: "cumulative",
        tierSpend: 10_000,
        tierAchieved: 1,
        share: 1,
      }),
    ).toBe(123)
  })

  it("a volume term's fixed tier pays in full while per-unit tiers pay only non-carved units", () => {
    const tiers = normalizeVolumeTiers([
      { tierNumber: 1, tierName: null, spendMin: 0, spendMax: null, volumeMin: 0, volumeMax: 99, rebateValue: 5, rebateType: "fixed_rebate_per_unit" },
      { tierNumber: 2, tierName: null, spendMin: 100, spendMax: null, volumeMin: 100, volumeMax: null, rebateValue: 2_500, rebateType: "fixed_rebate" },
    ])
    const paid = { count: 30, spend: 3_000 }
    expect(computeVolumeTierRebate(tiers, 120, 12_000, "cumulative", paid).rebateEarned).toBeCloseTo(2_500, 2)
    expect(computeVolumeTierRebate(tiers, 60, 6_000, "cumulative", paid).rebateEarned).toBeCloseTo(30 * 5, 2)
    expect(computeVolumeTierRebate(tiers, 120, 12_000, "marginal", paid).rebateEarned).toBeCloseTo(
      100 * (30 / 120) * 5 + 2_500,
      2,
    )
  })
})
