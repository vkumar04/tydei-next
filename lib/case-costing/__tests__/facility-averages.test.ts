import { describe, it, expect } from "vitest"
import { computeFacilityAverages } from "../facility-averages"
import { pricedCaseMargin } from "../priced-margin"

describe("computeFacilityAverages", () => {
  it("empty cases → all zeros", () => {
    const r = computeFacilityAverages({ cases: [] })
    expect(r.avgCaseCost).toBe(0)
    expect(r.avgReimbursementPerPricedCase).toBeNull()
    expect(r.avgPricedCaseCost).toBeNull()
    expect(r.avgMarginPct).toBeNull()
    expect(r.caseCount).toBe(0)
    expect(r.pricedCaseCount).toBe(0)
    expect(r).not.toHaveProperty("avgTimeInOrMinutes")
  })

  it("single case → averages equal the single case values", () => {
    const r = computeFacilityAverages({
      cases: [
        { reimbursementBasis: "stored" as const, totalSpend: 8_000, totalReimbursement: 10_000 },
      ],
    })
    expect(r.avgCaseCost).toBe(8_000)
    expect(r.avgReimbursementPerPricedCase).toBe(10_000)
    expect(r.avgMarginPct).toBe(20)
  })

  it("averages across multiple cases", () => {
    const r = computeFacilityAverages({
      cases: [
        { reimbursementBasis: "stored" as const, totalSpend: 10_000, totalReimbursement: 20_000 },
        { reimbursementBasis: "stored" as const, totalSpend: 20_000, totalReimbursement: 30_000 },
        { reimbursementBasis: "stored" as const, totalSpend: 30_000, totalReimbursement: 50_000 },
      ],
    })
    expect(r.avgCaseCost).toBe(20_000)
    expect(r.avgReimbursementPerPricedCase).toBeCloseTo(33_333.333, 2)
    expect(r.avgMarginPct).toBe(40)
  })

  it("avgMarginPct uses sum-method (not mean of per-case pct)", () => {
    const r = computeFacilityAverages({
      cases: [
        { reimbursementBasis: "stored" as const, totalSpend: 10, totalReimbursement: 100 },
        { reimbursementBasis: "stored" as const, totalSpend: 90_000, totalReimbursement: 100_000 },
      ],
    })
    expect(r.avgMarginPct).toBeCloseTo(10.08, 1)
    expect(r.avgMarginPct).toBeLessThan(50)
  })

  it("avgMarginPct is null when no case is priced", () => {
    const r = computeFacilityAverages({
      cases: [
        { reimbursementBasis: "stored" as const, totalSpend: 1_000, totalReimbursement: 0 },
        { reimbursementBasis: "stored" as const, totalSpend: 2_000, totalReimbursement: 0 },
      ],
    })
    expect(r.avgMarginPct).toBeNull()
    expect(r.avgCaseCost).toBe(1_500)
    expect(r.pricedCaseCount).toBe(0)
    expect(r.caseCount).toBe(2)
  })

  it("measures margin, reimbursement and priced cost on priced cases; case cost on all cases", () => {
    const cases = [
      { reimbursementBasis: "stored" as const, totalSpend: 400, totalReimbursement: 1_353 },
      { reimbursementBasis: "stored" as const, totalSpend: 20_000, totalReimbursement: 0 },
      { reimbursementBasis: "stored" as const, totalSpend: 18_996.03, totalReimbursement: 0 },
    ]
    const r = computeFacilityAverages({ cases })
    const priced = pricedCaseMargin(cases)
    expect(r.avgMarginPct).toBe(priced.marginPct)
    expect(r.avgMarginPct).toBeCloseTo(((1_353 - 400) / 1_353) * 100, 9)
    expect(r.avgReimbursementPerPricedCase).toBe(1_353)
    expect(r.avgPricedCaseCost).toBe(400)
    expect(r.avgCaseCost).toBeCloseTo(39_396.03 / 3, 6)
    expect(r.pricedCaseCount).toBe(1)
    expect(r.caseCount).toBe(3)
    expect(
      (1 - r.avgPricedCaseCost! / r.avgReimbursementPerPricedCase!) * 100,
    ).toBeCloseTo(r.avgMarginPct!, 9)
  })
})
