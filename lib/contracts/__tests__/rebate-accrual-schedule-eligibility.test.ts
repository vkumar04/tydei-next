import { describe, it, expect } from "vitest"
import {
  annualizePeriodCap,
  projectRebateAccrualSchedule,
  type AccrualTier,
} from "@/lib/contracts/rebate-accrual-schedule"
import { buildEvaluationPeriodAccruals } from "@/lib/contracts/accrual"

const percentLadder: AccrualTier[] = [
  { spendMin: 0, spendMax: 50_000, rebateValue: 2 },
  { spendMin: 50_000, spendMax: null, rebateValue: 4 },
]

describe("projectRebateAccrualSchedule — flat-dollar tiers", () => {
  const flatSingleTier: AccrualTier[] = [
    { spendMin: 0, spendMax: null, rebateValue: 0, fixedRebateAmount: 30_000 },
  ]

  it("cumulative: pays the flat $30,000 EVERY period once qualified, at a 0% rate", () => {
    const out = projectRebateAccrualSchedule({
      tiers: flatSingleTier,
      periodProjections: [
        { periodNumber: 1, projectedSpend: 100_000 },
        { periodNumber: 2, projectedSpend: 100_000 },
        { periodNumber: 3, projectedSpend: 100_000 },
      ],
      method: "cumulative",
      boundaryRule: "exclusive",
    })

    expect(out.map((r) => r.projectedRebate)).toEqual([30_000, 30_000, 30_000])
    expect(out.reduce((s, r) => s + r.projectedRebate, 0)).toBe(90_000)

    for (const row of out) {
      expect(row.rebateAccrualPercent).toBe(0)
      expect(row.achievedTier).toBe(1)
    }
  })

  it("cumulative: never scales the flat amount by spend", () => {
    const small = projectRebateAccrualSchedule({
      tiers: flatSingleTier,
      periodProjections: [{ periodNumber: 1, projectedSpend: 100_000 }],
      method: "cumulative",
      boundaryRule: "exclusive",
    })
    const large = projectRebateAccrualSchedule({
      tiers: flatSingleTier,
      periodProjections: [{ periodNumber: 1, projectedSpend: 5_000_000 }],
      method: "cumulative",
      boundaryRule: "exclusive",
    })
    expect(small[0]!.projectedRebate).toBe(30_000)
    expect(large[0]!.projectedRebate).toBe(30_000)
  })

  it("marginal: pays EACH traversed bracket's flat amount", () => {
    const flatLadder: AccrualTier[] = [
      {
        spendMin: 0,
        spendMax: 100_000,
        rebateValue: 0,
        fixedRebateAmount: 30_000,
      },
      {
        spendMin: 100_000,
        spendMax: null,
        rebateValue: 0,
        fixedRebateAmount: 50_000,
      },
    ]

    const marginal = projectRebateAccrualSchedule({
      tiers: flatLadder,
      periodProjections: [
        { periodNumber: 1, projectedSpend: 60_000 },
        { periodNumber: 2, projectedSpend: 100_000 },
      ],
      method: "marginal",
      boundaryRule: "exclusive",
    })

    expect(marginal.map((r) => r.projectedRebate)).toEqual([30_000, 80_000])
    expect(marginal.reduce((s, r) => s + r.projectedRebate, 0)).toBe(110_000)

    const cumulative = projectRebateAccrualSchedule({
      tiers: flatLadder,
      periodProjections: [
        { periodNumber: 1, projectedSpend: 60_000 },
        { periodNumber: 2, projectedSpend: 100_000 },
      ],
      method: "cumulative",
      boundaryRule: "exclusive",
    })
    expect(cumulative.map((r) => r.projectedRebate)).toEqual([30_000, 50_000])
    expect(cumulative.reduce((s, r) => s + r.projectedRebate, 0)).toBe(80_000)
    expect(cumulative[1]!.achievedTier).toBe(2)
    expect(cumulative[1]!.rebateAccrualPercent).toBe(0)
  })

  it("agrees with the canonical accrual writer on a flat-dollar term", () => {
    const YEARS = 5
    const MONTHLY = 100_000

    const projected = projectRebateAccrualSchedule({
      tiers: flatSingleTier,
      periodProjections: Array.from({ length: YEARS }, (_, i) => ({
        periodNumber: i + 1,
        projectedSpend: MONTHLY * 12,
      })),
      method: "cumulative",
      boundaryRule: "exclusive",
    })

    const series = Array.from({ length: YEARS * 12 }, (_, i) => ({
      month: `${2024 + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}`,
      spend: MONTHLY,
    }))
    const written = buildEvaluationPeriodAccruals(
      series,
      [
        {
          tierNumber: 1,
          tierName: null,
          spendMin: 0,
          spendMax: null,
          rebateValue: 0,
          fixedRebateAmount: 30_000,
        },
      ],
      "cumulative",
      "annual",
      new Date(Date.UTC(2024, 0, 1)),
    )

    expect(projected.map((p) => p.projectedRebate)).toEqual(
      written.map((w) => w.rebateEarned),
    )
    expect(projected.reduce((s, p) => s + p.projectedRebate, 0)).toBe(150_000)
  })
})

describe("projectRebateAccrualSchedule — percent ladders are untouched by the widening", () => {
  const periods = [
    { periodNumber: 1, projectedSpend: 25_000 },
    { periodNumber: 2, projectedSpend: 35_000 },
    { periodNumber: 3, projectedSpend: 40_000 },
  ]

  it("an omitted fixedRebateAmount and an explicit null are deep-equal", () => {
    const omitted = projectRebateAccrualSchedule({
      tiers: percentLadder,
      periodProjections: periods,
      method: "cumulative",
      boundaryRule: "exclusive",
    })
    const explicitNull = projectRebateAccrualSchedule({
      tiers: percentLadder.map((t) => ({ ...t, fixedRebateAmount: null })),
      periodProjections: periods,
      method: "cumulative",
      boundaryRule: "exclusive",
    })
    expect(explicitNull).toEqual(omitted)

    const marginalOmitted = projectRebateAccrualSchedule({
      tiers: percentLadder,
      periodProjections: periods,
      method: "marginal",
      boundaryRule: "exclusive",
    })
    const marginalNull = projectRebateAccrualSchedule({
      tiers: percentLadder.map((t) => ({ ...t, fixedRebateAmount: null })),
      periodProjections: periods,
      method: "marginal",
      boundaryRule: "exclusive",
    })
    expect(marginalNull).toEqual(marginalOmitted)
  })

  it("percent-only numbers are byte-identical to the pre-widening arithmetic", () => {
    const out = projectRebateAccrualSchedule({
      tiers: percentLadder,
      periodProjections: periods,
      method: "cumulative",
      boundaryRule: "exclusive",
    })
    expect(out.map((r) => r.projectedRebate)).toEqual([500, 1_900, 1_600])
    expect(out.map((r) => r.achievedTier)).toEqual([1, 2, 2])
    expect(out.map((r) => r.rebateAccrualPercent)).toEqual([2, 4, 4])
  })

  it("with no cap and no baseline the new fields are pass-throughs", () => {
    const out = projectRebateAccrualSchedule({
      tiers: percentLadder,
      periodProjections: periods,
      method: "cumulative",
      boundaryRule: "exclusive",
    })
    expect(out.map((r) => r.qualifyingSpend)).toEqual([25_000, 35_000, 40_000])
    expect(out.map((r) => r.cumulativeQualifyingSpend)).toEqual([
      25_000, 60_000, 100_000,
    ])
    expect(out.map((r) => r.cumulativeSpend)).toEqual([25_000, 60_000, 100_000])
    expect(out.map((r) => r.growthBaselineApplied)).toEqual([0, 0, 0])
    expect(out.map((r) => r.capApplied)).toEqual([0, 0, 0])
  })
})

describe("projectRebateAccrualSchedule — growth baseline", () => {
  it("subtracts the baseline PER PERIOD and accumulates the slices", () => {
    const out = projectRebateAccrualSchedule({
      tiers: percentLadder,
      periodProjections: [
        { periodNumber: 1, projectedSpend: 4_200_000 },
        { periodNumber: 2, projectedSpend: 4_200_000 },
        { periodNumber: 3, projectedSpend: 4_200_000 },
      ],
      method: "cumulative",
      boundaryRule: "exclusive",
      growthOnly: true,
      spendBaseline: 4_000_000,
    })

    expect(out.map((r) => r.qualifyingSpend)).toEqual([
      200_000, 200_000, 200_000,
    ])
    expect(out.map((r) => r.growthBaselineApplied)).toEqual([
      4_000_000, 4_000_000, 4_000_000,
    ])

    expect(out.map((r) => r.cumulativeQualifyingSpend)).toEqual([
      200_000, 400_000, 600_000,
    ])

    expect(out[1]!.cumulativeQualifyingSpend).not.toBe(4_400_000)
    expect(out[2]!.cumulativeQualifyingSpend).not.toBe(8_600_000)

    expect(out.map((r) => r.cumulativeSpend)).toEqual([
      4_200_000, 8_400_000, 12_600_000,
    ])
  })

  it("a shortfall period contributes 0, never a negative that offsets a growth period", () => {
    const out = projectRebateAccrualSchedule({
      tiers: [
        { spendMin: 0, spendMax: 500_000, rebateValue: 1 },
        { spendMin: 500_000, spendMax: null, rebateValue: 3 },
      ],
      periodProjections: [
        { periodNumber: 1, projectedSpend: 3_000_000 },
        { periodNumber: 2, projectedSpend: 5_000_000 },
      ],
      method: "cumulative",
      boundaryRule: "exclusive",
      growthOnly: true,
      spendBaseline: 4_000_000,
    })

    expect(out[0]!.qualifyingSpend).toBe(0)
    expect(out[0]!.qualifyingSpend).not.toBe(-1_000_000)
    expect(out[0]!.growthBaselineApplied).toBe(3_000_000)
    expect(out[0]!.cumulativeQualifyingSpend).toBe(0)
    expect(out[0]!.projectedRebate).toBe(0)

    expect(out[1]!.qualifyingSpend).toBe(1_000_000)
    expect(out[1]!.cumulativeQualifyingSpend).toBe(1_000_000)
    expect(out[1]!.cumulativeQualifyingSpend).not.toBe(0)

    expect(out[1]!.achievedTier).toBe(2)
    expect(out[1]!.rebateAccrualPercent).toBe(3)
    expect(out[1]!.projectedRebate).toBeCloseTo(30_000, 6)
  })

  it("growthOnly false leaves the baseline inert", () => {
    const out = projectRebateAccrualSchedule({
      tiers: percentLadder,
      periodProjections: [{ periodNumber: 1, projectedSpend: 4_200_000 }],
      method: "cumulative",
      boundaryRule: "exclusive",
      growthOnly: false,
      spendBaseline: 4_000_000,
    })
    expect(out[0]!.qualifyingSpend).toBe(4_200_000)
    expect(out[0]!.growthBaselineApplied).toBe(0)
    expect(out[0]!.cumulativeQualifyingSpend).toBe(4_200_000)
  })

  it("periodMonths pro-rates the annual baseline (3 months → baseline / 4)", () => {
    const out = projectRebateAccrualSchedule({
      tiers: percentLadder,
      periodProjections: [{ periodNumber: 1, projectedSpend: 1_250_000 }],
      method: "cumulative",
      boundaryRule: "exclusive",
      growthOnly: true,
      spendBaseline: 4_000_000,
      periodMonths: 3,
    })
    expect(out[0]!.growthBaselineApplied).toBe(1_000_000)
    expect(out[0]!.qualifyingSpend).toBe(250_000)
  })
})

describe("projectRebateAccrualSchedule — period cap", () => {
  it("clamps spend BEFORE the baseline and reports the removed dollars", () => {
    const out = projectRebateAccrualSchedule({
      tiers: percentLadder,
      periodProjections: [{ periodNumber: 1, projectedSpend: 5_000_000 }],
      method: "cumulative",
      boundaryRule: "exclusive",
      periodCap: 3_000_000,
      growthOnly: true,
      spendBaseline: 1_000_000,
    })
    expect(out[0]!.capApplied).toBe(2_000_000)
    expect(out[0]!.growthBaselineApplied).toBe(1_000_000)
    expect(out[0]!.qualifyingSpend).toBe(2_000_000)
    expect(out[0]!.qualifyingSpend).not.toBe(3_000_000)
  })

  it("a cap larger than spend removes nothing", () => {
    const out = projectRebateAccrualSchedule({
      tiers: percentLadder,
      periodProjections: [{ periodNumber: 1, projectedSpend: 4_000_000 }],
      method: "cumulative",
      boundaryRule: "exclusive",
      periodCap: 10_000_000,
    })
    expect(out[0]!.capApplied).toBe(0)
    expect(out[0]!.qualifyingSpend).toBe(4_000_000)
  })

  it("a negative or non-finite cap is ignored", () => {
    const spend = [{ periodNumber: 1, projectedSpend: 4_000_000 }]
    for (const badCap of [-1, -5_000_000, Number.NaN, Number.POSITIVE_INFINITY]) {
      const out = projectRebateAccrualSchedule({
        tiers: percentLadder,
        periodProjections: spend,
        method: "cumulative",
        boundaryRule: "exclusive",
        periodCap: badCap,
      })
      expect(out[0]!.capApplied).toBe(0)
      expect(out[0]!.qualifyingSpend).toBe(4_000_000)
      expect(Number.isFinite(out[0]!.projectedRebate)).toBe(true)
    }
  })

  it("cap slices accumulate per period rather than against the running total", () => {
    const out = projectRebateAccrualSchedule({
      tiers: percentLadder,
      periodProjections: [
        { periodNumber: 1, projectedSpend: 80_000 },
        { periodNumber: 2, projectedSpend: 80_000 },
      ],
      method: "cumulative",
      boundaryRule: "exclusive",
      periodCap: 50_000,
    })
    expect(out.map((r) => r.capApplied)).toEqual([30_000, 30_000])
    expect(out.map((r) => r.qualifyingSpend)).toEqual([50_000, 50_000])
    expect(out.map((r) => r.cumulativeQualifyingSpend)).toEqual([
      50_000, 100_000,
    ])
    expect(out.map((r) => r.cumulativeSpend)).toEqual([80_000, 160_000])
  })
})

describe("projectRebateAccrualSchedule — gross vs qualifying spend", () => {
  it("keeps cumulativeSpend gross while tier lookup follows cumulativeQualifyingSpend", () => {
    const out = projectRebateAccrualSchedule({
      tiers: [
        { spendMin: 0, spendMax: 1_000_000, rebateValue: 1 },
        { spendMin: 1_000_000, spendMax: null, rebateValue: 5 },
      ],
      periodProjections: [{ periodNumber: 1, projectedSpend: 4_200_000 }],
      method: "cumulative",
      boundaryRule: "exclusive",
      growthOnly: true,
      spendBaseline: 4_000_000,
    })

    expect(out[0]!.cumulativeSpend).toBe(4_200_000)
    expect(out[0]!.cumulativeQualifyingSpend).toBe(200_000)

    expect(out[0]!.achievedTier).toBe(1)
    expect(out[0]!.rebateAccrualPercent).toBe(1)
    expect(out[0]!.projectedRebate).toBeCloseTo(2_000, 6)
    expect(out[0]!.projectedRebate).not.toBeCloseTo(210_000, 6)
  })
})

describe("annualizePeriodCap", () => {
  it("scales each cadence up to one year", () => {
    expect(annualizePeriodCap(100_000, "monthly", 5)).toBe(1_200_000)
    expect(annualizePeriodCap(100_000, "quarterly", 5)).toBe(400_000)
    expect(annualizePeriodCap(100_000, "semi_annual", 5)).toBe(200_000)
    expect(annualizePeriodCap(100_000, "annual", 5)).toBe(100_000)
  })

  it("spreads a lifetime cap evenly across the term", () => {
    expect(annualizePeriodCap(1_000_000, "lifetime", 5)).toBe(200_000)
    expect(annualizePeriodCap(1_000_000, "lifetime", 4)).toBe(250_000)
    expect(annualizePeriodCap(1_000_000, "lifetime", 0)).toBe(1_000_000)
  })

  it("returns null for an absent, negative, or non-finite cap", () => {
    expect(annualizePeriodCap(null, "monthly", 5)).toBeNull()
    expect(annualizePeriodCap(undefined, "monthly", 5)).toBeNull()
    expect(annualizePeriodCap(-1, "monthly", 5)).toBeNull()
    expect(annualizePeriodCap(Number.NaN, "monthly", 5)).toBeNull()
    expect(annualizePeriodCap(Number.POSITIVE_INFINITY, "monthly", 5)).toBeNull()
  })

  it("passes an unknown cadence through unscaled", () => {
    expect(annualizePeriodCap(100_000, "biweekly", 5)).toBe(100_000)
    expect(annualizePeriodCap(100_000, "", 5)).toBe(100_000)
    expect(annualizePeriodCap(0, "monthly", 5)).toBe(0)
  })
})
