import { describe, it, expect } from "vitest"
import {
  calculateSurgeonScores,
  calculateMargin,
  DEFAULT_AGE_UNDER_65_PCT,
  DEFAULT_BMI_UNDER_40_PCT,
} from "../score-calc"

describe("calculateSurgeonScores (s3-surgeon-score, v0 5-part)", () => {
  it("payorMixScore = (commercial / total) × 100", () => {
    const r = calculateSurgeonScores({
      commercialOrPrivatePayors: 7,
      totalPayors: 10,
      avgSpendPerCase: 0,
    })
    expect(r.payorMixScore).toBe(70)
  })

  it("scores payor mix 0 when there is no payor data", () => {
    const r = calculateSurgeonScores({
      commercialOrPrivatePayors: 0,
      totalPayors: 0,
      avgSpendPerCase: 1000,
    })
    expect(r.payorMixScore).toBe(0)
  })

  it("spendScore = clamp(100 - avg/500, 0, 100)", () => {
    const base = { commercialOrPrivatePayors: 0, totalPayors: 1 }
    expect(calculateSurgeonScores({ ...base, avgSpendPerCase: 20_000 }).spendScore).toBe(60)
    expect(calculateSurgeonScores({ ...base, avgSpendPerCase: 100_000 }).spendScore).toBe(0)
    expect(calculateSurgeonScores({ ...base, avgSpendPerCase: 0 }).spendScore).toBe(100)
  })

  it("defaults BMI to 80 and age to 70, and scores missing OR time 0", () => {
    const r = calculateSurgeonScores({
      commercialOrPrivatePayors: 7,
      totalPayors: 10,
      avgSpendPerCase: 20_000,
    })
    expect(DEFAULT_BMI_UNDER_40_PCT).toBe(80)
    expect(DEFAULT_AGE_UNDER_65_PCT).toBe(70)
    expect(r.bmiScore).toBe(80)
    expect(r.ageScore).toBe(70)
    expect(r.timeScore).toBe(0)
    expect(r.overallScore).toBe(Math.round((70 + 80 + 70 + 60 + 0) / 5))
    const rNull = calculateSurgeonScores({
      commercialOrPrivatePayors: 7,
      totalPayors: 10,
      avgSpendPerCase: 20_000,
      bmiUnder40Pct: null,
      ageUnder65Pct: null,
      avgCaseTimeMinutes: null,
    })
    expect(rNull.overallScore).toBe(r.overallScore)
  })

  it("overallScore = mean of the five parts", () => {
    const r = calculateSurgeonScores({
      commercialOrPrivatePayors: 7,
      totalPayors: 10,
      avgSpendPerCase: 20_000,
      avgCaseTimeMinutes: 0,
    })
    expect(r.overallScore).toBe(76)
  })

  it("uses real BMI, age and OR time when supplied", () => {
    const r = calculateSurgeonScores({
      commercialOrPrivatePayors: 7,
      totalPayors: 10,
      avgSpendPerCase: 20_000,
      bmiUnder40Pct: 90,
      ageUnder65Pct: 50,
      avgCaseTimeMinutes: 100,
    })
    expect(r.overallScore).toBe(Math.round((70 + 60 + 90 + 50 + 80) / 5))
  })

  it("tops out at 70 when BMI, age and OR time are missing, so green is unreachable", () => {
    const r = calculateSurgeonScores({
      commercialOrPrivatePayors: 10,
      totalPayors: 10,
      avgSpendPerCase: 0,
    })
    expect(r.overallScore).toBe(70)
    expect(r.color).toBe("amber")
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

  it("color <50 → red", () => {
    const r = calculateSurgeonScores({
      commercialOrPrivatePayors: 1,
      totalPayors: 10,
      avgSpendPerCase: 100_000,
    })
    expect(r.color).toBe("red")
  })

  it("boundary at 75 is green (inclusive)", () => {
    const r = calculateSurgeonScores({
      commercialOrPrivatePayors: 10,
      totalPayors: 10,
      avgSpendPerCase: 0,
      bmiUnder40Pct: 75,
      ageUnder65Pct: 50,
      avgCaseTimeMinutes: 250,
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
