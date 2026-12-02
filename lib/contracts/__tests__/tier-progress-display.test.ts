import { describe, it, expect } from "vitest"
import { calculateTierProgress } from "@/lib/contracts/tier-progress"
import {
  formatTierRebateLabel,
  formatTierDollarAnnotation,
} from "@/lib/contracts/tier-rebate-label"
import { computeTierBarProgress } from "@/lib/contracts/tier-metric"
import type { TierLike } from "@/lib/rebates/calculate"

describe("tier-progress display (Charles R5.22 regression)", () => {
  const cumulativeTiers: TierLike[] = [
    { tierNumber: 1, spendMin: 0, spendMax: 5_500_000, rebateValue: 0.03 },
    { tierNumber: 2, spendMin: 5_500_000, spendMax: null, rebateValue: 0.05 },
  ]

  it("renders 0.03 as '3.0%' on the cumulative tier-progress card", () => {
    const progress = calculateTierProgress(4_700_000, cumulativeTiers, "cumulative")
    expect(progress.currentTier?.tierNumber).toBe(1)
    const label = formatTierRebateLabel(
      "percent_of_spend",
      Number(progress.currentTier!.rebateValue),
    )
    expect(label).toBe("3.0%")
    expect(label).not.toBe("300.0%")
    expect(label).not.toBe("0.03%")
  })

  it("renders 0.03 as '3.0%' on the marginal tier-progress card", () => {
    const progress = calculateTierProgress(4_700_000, cumulativeTiers, "marginal")
    expect(progress.currentTier?.tierNumber).toBe(1)
    const label = formatTierRebateLabel(
      "percent_of_spend",
      Number(progress.currentTier!.rebateValue),
    )
    expect(label).toBe("3.0%")
    expect(label).not.toBe("300.0%")
  })

  it("progress toward the next tier reads ~85% for $4.7M of a $5.5M bracket", () => {
    const progress = calculateTierProgress(4_700_000, cumulativeTiers, "cumulative")
    expect(progress.progressPercent).toBeGreaterThan(80)
    expect(progress.progressPercent).toBeLessThan(90)
    expect(progress.progressPercent).toBeLessThanOrEqual(100)
  })
})

describe("tier dollar annotation (Charles W1.I / N10 re-label)", () => {
  it("shows projection, clearly labeled, on the current tier (Charles iMessage 2026-04-20 N10)", () => {
    const annotation = formatTierDollarAnnotation(
      { tierNumber: 2, spendMin: 300_000, rebateType: "percent_of_spend", rebateValue: 0.04 },
      412_000,
      2,
      false,
    )
    expect(annotation).not.toBeNull()
    expect(annotation).toContain("projects")
    expect(annotation).not.toContain("earning ")
    expect(annotation).toContain("$16,480")
    expect(annotation).toContain("$412,000")
  })

  it("shows '$Y to unlock' on tiers above current spend", () => {
    const annotation = formatTierDollarAnnotation(
      { tierNumber: 3, spendMin: 500_000, rebateType: "percent_of_spend", rebateValue: 0.06 },
      412_056,
      2,
      false,
    )
    expect(annotation).not.toBeNull()
    expect(annotation).toBe("$87,944 to unlock")
  })

  it("renders non-percent tiers with per-unit / flat / per-procedure annotations", () => {
    const perUnit = formatTierDollarAnnotation(
      { tierNumber: 1, spendMin: 0, rebateType: "fixed_rebate_per_unit", rebateValue: 50 },
      0,
      1,
      false,
    )
    expect(perUnit).toBe("$50.00 per unit")

    const flat = formatTierDollarAnnotation(
      { tierNumber: 1, spendMin: 0, rebateType: "fixed_rebate", rebateValue: 10_000 },
      0,
      1,
      false,
    )
    expect(flat).toBe("$10,000.00 flat per period")

    const perProc = formatTierDollarAnnotation(
      { tierNumber: 1, spendMin: 0, rebateType: "per_procedure_rebate", rebateValue: 75 },
      0,
      1,
      false,
    )
    expect(perProc).toBe("$75.00 per procedure")
  })

  it("annotates the top tier reached with 'top rate — currently earning $X'", () => {
    const annotation = formatTierDollarAnnotation(
      { tierNumber: 3, spendMin: 1_000_000, rebateType: "percent_of_spend", rebateValue: 0.06 },
      375_000,
      3,
      true,
    )
    expect(annotation).not.toBeNull()
    expect(annotation).toContain("top rate")
    expect(annotation).toContain("$22,500")
  })
})

describe("computeTierBarProgress — market-share metric routing (bugs.rtfd 2026-06-11 A3)", () => {
  it("superseded band (0–50%) at 71.1% share fills 100", () => {
    expect(
      computeTierBarProgress({ metric: 71.1, thresholdMin: 0, thresholdMax: 50 }),
    ).toBe(100)
  })

  it("current band (50–100%) at 71.1% share fills ≈42.2", () => {
    expect(
      computeTierBarProgress({ metric: 71.1, thresholdMin: 50, thresholdMax: 100 }),
    ).toBeCloseTo(42.2, 5)
  })

  it("unreached open-ended band (100%+) at 71.1% share fills 0 — never full", () => {
    expect(
      computeTierBarProgress({ metric: 71.1, thresholdMin: 100, thresholdMax: null }),
    ).toBe(0)
  })

  it("metric exactly at an open-ended threshold fills 100", () => {
    expect(
      computeTierBarProgress({ metric: 100, thresholdMin: 100, thresholdMax: null }),
    ).toBe(100)
  })

  it("spend-dollar current bracket keeps the legacy partial fill (412k of 300k–500k → 56)", () => {
    expect(
      computeTierBarProgress({
        metric: 412_000,
        thresholdMin: 300_000,
        thresholdMax: 500_000,
      }),
    ).toBeCloseTo(56, 5)
  })

  it("spend-dollar below-threshold tier fills 0; exceeded bounded tier fills 100", () => {
    expect(
      computeTierBarProgress({
        metric: 412_000,
        thresholdMin: 500_000,
        thresholdMax: null,
      }),
    ).toBe(0)
    expect(
      computeTierBarProgress({
        metric: 412_000,
        thresholdMin: 0,
        thresholdMax: 300_000,
      }),
    ).toBe(100)
  })
})
