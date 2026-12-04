import { describe, it, expect } from "vitest"
import { calculateSurgeonScores, calculateMargin } from "../score-calc"

describe("calculateSurgeonScores (s3-surgeon-score)", () => {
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

  it("spendScore = clamp(100 - avg/500, 0, 100)", () => {
    const base = { commercialOrPrivatePayors: 0, totalPayors: 1 }
    expect(calculateSurgeonScores({ ...base, avgSpendPerCase: 20_000 }).spendScore).toBe(60)
    expect(calculateSurgeonScores({ ...base, avgSpendPerCase: 100_000 }).spendScore).toBe(0)
    expect(calculateSurgeonScores({ ...base, avgSpendPerCase: 0 }).spendScore).toBe(100)
  })

  it("leaves BMI, age and OR time out of the score when they have no data", () => {
    const r = calculateSurgeonScores({
      commercialOrPrivatePayors: 7,
      totalPayors: 10,
      avgSpendPerCase: 20_000,
    })
    expect(r.bmiScore).toBeNull()
    expect(r.ageScore).toBeNull()
    expect(r.timeScore).toBeNull()
    expect(r.overallScore).toBe(Math.round((70 + 60) / 2))
  })

  it("a missing input never scores 0 and never takes a default", () => {
    const withNulls = calculateSurgeonScores({
      commercialOrPrivatePayors: 7,
      totalPayors: 10,
      avgSpendPerCase: 20_000,
      bmiUnder40Pct: null,
      ageUnder65Pct: null,
      avgCaseTimeMinutes: null,
    })
    const without = calculateSurgeonScores({
      commercialOrPrivatePayors: 7,
      totalPayors: 10,
      avgSpendPerCase: 20_000,
    })
    expect(withNulls.overallScore).toBe(without.overallScore)
    expect(withNulls.timeScore).toBeNull()
    expect(withNulls.overallScore).toBe(65)
  })

  it("re-weights over the spend score alone when payor data is missing too", () => {
    const r = calculateSurgeonScores({
      commercialOrPrivatePayors: 0,
      totalPayors: 0,
      avgSpendPerCase: 20_000,
    })
    expect(r.overallScore).toBe(60)
  })

  it("includes BMI, age and OR time once real data is supplied", () => {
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

  it("color ≥75 → green", () => {
    const r = calculateSurgeonScores({
      commercialOrPrivatePayors: 9,
      totalPayors: 10,
      avgSpendPerCase: 10_000,
    })
    expect(r.overallScore).toBe(85)
    expect(r.color).toBe("green")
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
      avgSpendPerCase: 25_000,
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

describe("the score names the inputs it used (s3-surgeon-score)", () => {
  it("names spend per case and payor mix, and says what payor mix means", async () => {
    const { surgeonScoreInputsNote } = await import("@/lib/case-costing/score-calc")
    const both = surgeonScoreInputsNote(true)
    expect(both).toContain("spend per case")
    expect(both).toContain("payor mix")
    expect(both).toContain("share of the payor classes seen")
    expect(both).toContain("not a share of cases or dollars")
    expect(both).toContain("BMI, age and OR time are left out")
    const spendOnly = surgeonScoreInputsNote(false)
    expect(spendOnly).toContain("spend per case only")
    expect(spendOnly).toContain("no payor data")
  })

  it("the scorecard prints the note above the table and on each score", async () => {
    const { readFileSync } = await import("node:fs")
    const { join } = await import("node:path")
    const tab = readFileSync(
      join(process.cwd(), "components/facility/case-costing/surgeons-tab.tsx"),
      "utf8",
    )
    expect(tab).toContain("surgeonScoreInputsNote(true)")
    const cols = readFileSync(
      join(process.cwd(), "components/facility/case-costing/surgeon-scorecard-columns.tsx"),
      "utf8",
    )
    expect(cols).toContain("surgeonScoreInputsNote(s.payorMixScore !== null)")
  })
})
