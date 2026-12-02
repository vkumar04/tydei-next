import { describe, it, expect } from "vitest"
import { calculateSurgeonScores, calculateMargin } from "../score-calc"

describe("calculateSurgeonScores", () => {
  it("payorMixScore = (commercial / total) × 100", () => {
    const r = calculateSurgeonScores({
      commercialOrPrivatePayors: 7,
      totalPayors: 10,
      avgSpendPerCase: 0,
    })
    expect(r.payorMixScore).toBe(70)
  })

  it("returns a null payor mix score when there is no payor data", () => {
    const r = calculateSurgeonScores({
      commercialOrPrivatePayors: 0,
      totalPayors: 0,
      avgSpendPerCase: 1000,
    })
    expect(r.payorMixScore).toBeNull()
  })

  it("re-weights overallScore over the other four dimensions when payor data is missing", () => {
    const r = calculateSurgeonScores({
      commercialOrPrivatePayors: 0,
      totalPayors: 0,
      avgSpendPerCase: 20_000,
      avgCaseTimeMinutes: 0,
    })
    expect(r.overallScore).toBe(Math.round((80 + 70 + 60 + 100) / 4))
    const withZeroCommercial = calculateSurgeonScores({
      commercialOrPrivatePayors: 0,
      totalPayors: 10,
      avgSpendPerCase: 20_000,
      avgCaseTimeMinutes: 0,
    })
    expect(withZeroCommercial.overallScore).toBe(Math.round((0 + 80 + 70 + 60 + 100) / 5))
  })

  it("spendScore = clamp(100 - avg/500, 0, 100)", () => {
    const r1 = calculateSurgeonScores({
      commercialOrPrivatePayors: 0,
      totalPayors: 1,
      avgSpendPerCase: 20_000,
    })
    expect(r1.spendScore).toBe(60)

    const r2 = calculateSurgeonScores({
      commercialOrPrivatePayors: 0,
      totalPayors: 1,
      avgSpendPerCase: 100_000,
    })
    expect(r2.spendScore).toBe(0)

    const r3 = calculateSurgeonScores({
      commercialOrPrivatePayors: 0,
      totalPayors: 1,
      avgSpendPerCase: 0,
    })
    expect(r3.spendScore).toBe(100)
  })

  it("overallScore = mean of 5 dimensions (v0 5-dim formula)", () => {
    const r = calculateSurgeonScores({
      commercialOrPrivatePayors: 7,
      totalPayors: 10,
      avgSpendPerCase: 20_000,
      avgCaseTimeMinutes: 0,
    })
    expect(r.overallScore).toBe(76)
  })

  it("timeScore = 0 when avgCaseTimeMinutes is missing (audit M9)", () => {
    const r = calculateSurgeonScores({
      commercialOrPrivatePayors: 7,
      totalPayors: 10,
      avgSpendPerCase: 20_000,
    })
    expect(r.timeScore).toBe(0)
    expect(r.overallScore).toBe(56)

    const rNull = calculateSurgeonScores({
      commercialOrPrivatePayors: 7,
      totalPayors: 10,
      avgSpendPerCase: 20_000,
      avgCaseTimeMinutes: null,
    })
    expect(rNull.timeScore).toBe(0)
  })

  it("color ≥75 → green", () => {
    const r = calculateSurgeonScores({
      commercialOrPrivatePayors: 9,
      totalPayors: 10,
      avgSpendPerCase: 10_000,
      avgCaseTimeMinutes: 50,
    })
    expect(r.color).toBe("green")
    expect(r.overallScore).toBeGreaterThanOrEqual(75)
  })

  it("color ≥50 and <75 → amber", () => {
    const r = calculateSurgeonScores({
      commercialOrPrivatePayors: 6,
      totalPayors: 10,
      avgSpendPerCase: 20_000,
    })
    expect(r.color).toBe("amber")
  })

  it("color <50 → red (requires low dimensions, explicit bmi/age)", () => {
    const r = calculateSurgeonScores({
      commercialOrPrivatePayors: 1,
      totalPayors: 10,
      avgSpendPerCase: 100_000,
      bmiUnder40Pct: 0,
      ageUnder65Pct: 0,
      avgCaseTimeMinutes: 1_000,
    })
    expect(r.color).toBe("red")
  })

  it("boundary at 75 is green (inclusive)", () => {
    const r = calculateSurgeonScores({
      commercialOrPrivatePayors: 10,
      totalPayors: 10,
      avgSpendPerCase: 25_000,
      avgCaseTimeMinutes: 125,
    })
    expect(r.overallScore).toBe(75)
    expect(r.color).toBe("green")
  })
})

describe("calculateMargin", () => {
  it("computes gross margin + percent", () => {
    const r = calculateMargin({
      totalSpend: 6_000,
      totalReimbursement: 10_000,
    })
    expect(r.grossMargin).toBe(4_000)
    expect(r.marginPct).toBe(40)
  })

  it("trend UP when marginPct >= 30", () => {
    const r = calculateMargin({ totalSpend: 70, totalReimbursement: 100 })
    expect(r.marginPct).toBe(30)
    expect(r.trend).toBe("UP")
  })

  it("trend DOWN when marginPct < 30", () => {
    const r = calculateMargin({ totalSpend: 75, totalReimbursement: 100 })
    expect(r.marginPct).toBe(25)
    expect(r.trend).toBe("DOWN")
  })

  it("safe with zero reimbursement (no NaN)", () => {
    const r = calculateMargin({ totalSpend: 1_000, totalReimbursement: 0 })
    expect(r.grossMargin).toBe(-1_000)
    expect(r.marginPct).toBe(0)
    expect(r.trend).toBe("DOWN")
  })

  it("negative margin when spend exceeds reimbursement", () => {
    const r = calculateMargin({
      totalSpend: 5_000,
      totalReimbursement: 4_000,
    })
    expect(r.grossMargin).toBe(-1_000)
    expect(r.marginPct).toBe(-25)
    expect(r.trend).toBe("DOWN")
  })
})
