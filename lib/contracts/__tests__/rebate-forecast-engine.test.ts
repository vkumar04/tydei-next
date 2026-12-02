import { describe, it, expect } from "vitest"
import { computeRebateForecast, forecastSpendTerm } from "@/lib/contracts/rebate-forecast-engine"

const months = (n: number): Map<string, number> => {
  const m = new Map<string, number>()
  for (let i = 1; i <= n; i++) {
    m.set(`2026-${String(i).padStart(2, "0")}`, 10_000)
  }
  return m
}

describe("computeRebateForecast — carve-out flat rate", () => {
  it("projects rebate at the flat effective rate for a carve-out contract", () => {
    const result = computeRebateForecast({
      monthlySpend: months(6),
      terms: [{ termType: "carve_out", tiers: [] }],
      carveOutEffectiveRate: 0.03,
      forecastMonths: 3,
    })

    expect(result.history.length).toBe(6)
    expect(result.forecast.length).toBe(3)
    for (const p of result.history) {
      expect(p.achievedTier).toBe(0)
      expect(p.achievedRatePct).toBe(3)
      expect(p.rebateForPeriod).toBeCloseTo(p.spend * 0.03, 2)
    }
    for (const p of result.forecast) {
      expect(p.rebateForPeriod).toBeGreaterThan(0)
      expect(p.achievedRatePct).toBe(3)
    }
  })

  it("ignores the flat rate and uses tiers when carveOutEffectiveRate is absent", () => {
    const result = computeRebateForecast({
      monthlySpend: months(6),
      terms: [
        {
          termType: "spend_rebate",
          tiers: [
            {
              tierNumber: 1,
              spendMin: 0,
              rebateValue: 0.02,
              rebateType: "percent_of_spend",
            },
          ],
        },
      ],
      forecastMonths: 3,
    })
    expect(result.history[0].achievedTier).toBe(1)
    expect(result.history[0].achievedRatePct).toBe(2)
  })
})

describe("computeRebateForecast — rebate units per rebateType", () => {
  const flatMonths = (amount: number): Map<string, number> => {
    const m = new Map<string, number>()
    for (let i = 1; i <= 12; i++) {
      m.set(`2026-${String(i).padStart(2, "0")}`, amount)
    }
    return m
  }

  it("books a fixed_rebate tier once when YTD spend crosses it, never as a percent", () => {
    const result = computeRebateForecast({
      monthlySpend: flatMonths(100_000),
      terms: [
        {
          termType: "spend_rebate",
          tiers: [
            { tierNumber: 1, spendMin: 500_000, rebateValue: 30_000, rebateType: "fixed_rebate" },
            { tierNumber: 2, spendMin: 1_000_000, rebateValue: 50_000, rebateType: "fixed_rebate" },
          ],
        },
      ],
      forecastMonths: 1,
    })
    const rebates = result.history.map((p) => p.rebateForPeriod)
    expect(rebates.slice(0, 4)).toEqual([0, 0, 0, 0])
    expect(rebates[4]).toBe(30_000)
    expect(rebates.slice(5, 9)).toEqual([0, 0, 0, 0])
    expect(rebates[9]).toBe(20_000)
    expect(rebates.reduce((s, v) => s + v, 0)).toBe(50_000)
    for (const p of result.history) {
      expect(p.achievedRatePct).toBe(0)
    }
    expect(result.history[9]!.achievedTier).toBe(2)
  })

  it("books a $0-threshold fixed_rebate tier in the first month of the year", () => {
    const result = computeRebateForecast({
      monthlySpend: flatMonths(100_000),
      terms: [
        {
          termType: "spend_rebate",
          tiers: [
            { tierNumber: 1, spendMin: 0, rebateValue: 10_000, rebateType: "fixed_rebate" },
            { tierNumber: 2, spendMin: 500_000, rebateValue: 25_000, rebateType: "fixed_rebate" },
          ],
        },
      ],
      forecastMonths: 1,
    })
    const rebates = result.history.map((p) => p.rebateForPeriod)
    expect(rebates[0]).toBe(10_000)
    expect(rebates[4]).toBe(15_000)
    expect(rebates.reduce((s, v) => s + v, 0)).toBe(25_000)
  })

  it("books a $0-threshold fixed tier once even after leading zero-spend months", () => {
    const monthlySpend = new Map<string, number>([
      ["2026-01", 0],
      ["2026-02", 0],
      ["2026-03", 100_000],
      ["2026-04", 100_000],
    ])
    const result = computeRebateForecast({
      monthlySpend,
      terms: [
        {
          termType: "spend_rebate",
          tiers: [{ tierNumber: 1, spendMin: 0, rebateValue: 10_000, rebateType: "fixed_rebate" }],
        },
      ],
      forecastMonths: 3,
    })
    const historyTotal = result.history.reduce((s, p) => s + p.rebateForPeriod, 0)
    const forecastTotal = result.forecast.reduce((s, p) => s + p.rebateForPeriod, 0)
    expect(historyTotal).toBe(10_000)
    expect(forecastTotal).toBe(0)
  })

  it("keys December-ending history into January forecasts and resets fixed tiers for the new year", () => {
    const monthlySpend = new Map<string, number>(
      Array.from({ length: 12 }, (_, i) => [`2026-${String(i + 1).padStart(2, "0")}`, 100_000] as const),
    )
    const result = computeRebateForecast({
      monthlySpend,
      terms: [
        {
          termType: "spend_rebate",
          tiers: [{ tierNumber: 1, spendMin: 0, rebateValue: 10_000, rebateType: "fixed_rebate" }],
        },
      ],
      forecastMonths: 2,
    })
    expect(result.forecast.map((p) => p.period)).toEqual(["2027-01", "2027-02"])
    expect(result.forecast[0]!.rebateForPeriod).toBeGreaterThanOrEqual(10_000)
    expect(result.forecast.reduce((s, p) => s + p.rebateForPeriod - p.spend * (p.achievedRatePct / 100), 0)).toBe(10_000)
  })

  it("projects no spend-basis dollars for fixed_rebate_per_unit and per_procedure_rebate tiers", () => {
    for (const rebateType of ["fixed_rebate_per_unit", "per_procedure_rebate"] as const) {
      const result = computeRebateForecast({
        monthlySpend: flatMonths(100_000),
        terms: [
          {
            termType: "spend_rebate",
            tiers: [{ tierNumber: 1, spendMin: 0, rebateValue: 100, rebateType }],
          },
        ],
        forecastMonths: 3,
      })
      for (const p of [...result.history, ...result.forecast]) {
        expect(p.achievedTier).toBe(1)
        expect(p.rebateForPeriod).toBe(0)
        expect(p.achievedRatePct).toBe(0)
      }
    }
  })

  it("keeps percent_of_spend at spend × fraction per period", () => {
    const result = computeRebateForecast({
      monthlySpend: flatMonths(100_000),
      terms: [
        {
          termType: "spend_rebate",
          tiers: [
            { tierNumber: 1, spendMin: 0, rebateValue: 0.02, rebateType: "percent_of_spend" },
            { tierNumber: 2, spendMin: 550_000, rebateValue: 0.03, rebateType: "percent_of_spend" },
          ],
        },
      ],
      forecastMonths: 1,
    })
    expect(result.history[4]!.achievedTier).toBe(1)
    expect(result.history[4]!.rebateForPeriod).toBe(2_000)
    expect(result.history[5]!.achievedTier).toBe(2)
    expect(result.history[5]!.achievedRatePct).toBe(3)
    expect(result.history[5]!.rebateForPeriod).toBe(3_000)
  })
})

describe("forecastSpendTerm — one term choice for loader and engine", () => {
  const ladder = (id: string, rate: number) => ({
    id,
    termType: "spend_rebate",
    tiers: [{ tierNumber: 1, spendMin: 0, rebateValue: rate, rebateType: "percent_of_spend" as const }],
  })

  it("prefers the dollar-ladder term that has an open period", () => {
    const terms = [ladder("ended", 0.01), ladder("open", 0.05)]
    expect(forecastSpendTerm(terms, new Set(["open"]))?.id).toBe("open")
    expect(forecastSpendTerm(terms)?.id).toBe("ended")
  })

  it("skips tie-in and carve-out terms ahead of a spend ladder", () => {
    const terms = [
      { id: "tie", termType: "tie_in", tiers: ladder("x", 0.09).tiers },
      ladder("spend", 0.02),
    ]
    expect(forecastSpendTerm(terms)?.id).toBe("spend")
  })

  it("the engine rates history with the open-period term's ladder", () => {
    const result = computeRebateForecast({
      monthlySpend: months(6),
      terms: [ladder("ended", 0.01), ladder("open", 0.05)],
      openTermIds: new Set(["open"]),
      forecastMonths: 2,
    })
    for (const p of result.history) {
      expect(p.achievedRatePct).toBe(5)
      expect(p.rebateForPeriod).toBeCloseTo(p.spend * 0.05, 2)
    }
  })
})
