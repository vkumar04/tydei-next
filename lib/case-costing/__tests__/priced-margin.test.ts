import { describe, it, expect } from "vitest"
import {
  formatPricedMarginPct,
  isPricedCase,
  pricedCaseMargin,
  pricedCoverageLabel,
} from "@/lib/case-costing/priced-margin"

const c = (totalSpend: number, totalReimbursement: number) => ({ totalSpend, totalReimbursement })

describe("pricedCaseMargin", () => {
  it("measures margin on priced cases only", () => {
    const m = pricedCaseMargin([c(400, 1_353), c(20_000, 0), c(18_996.03, 0)])
    expect(m.caseCount).toBe(3)
    expect(m.pricedCaseCount).toBe(1)
    expect(m.pricedSpend).toBe(400)
    expect(m.pricedReimbursement).toBe(1_353)
    expect(m.pricedMargin).toBe(953)
    expect(m.marginPct).toBeCloseTo(((1_353 - 400) / 1_353) * 100, 9)
  })

  it("does not charge the spend of unpriced cases against the priced revenue", () => {
    const mixed = pricedCaseMargin([c(400, 1_353), c(38_996.03, 0)])
    const allCases = ((1_353 - 39_396.03) / 1_353) * 100
    expect(allCases).toBeCloseTo(-2811.8, 1)
    expect(mixed.marginPct).toBeGreaterThan(0)
    expect(mixed.marginPct).not.toBeCloseTo(allCases, 0)
  })

  it("equals total-over-total when every case is priced", () => {
    const m = pricedCaseMargin([c(1_000, 2_000), c(3_000, 4_000)])
    expect(m.pricedCaseCount).toBe(2)
    expect(m.marginPct).toBeCloseTo(((6_000 - 4_000) / 6_000) * 100, 9)
  })

  it("keeps a real loss on a priced case negative", () => {
    expect(pricedCaseMargin([c(3_000, 2_000)]).marginPct).toBeCloseTo(-50, 9)
  })

  it("has no margin when nothing is priced", () => {
    const m = pricedCaseMargin([c(500, 0), c(700, 0)])
    expect(m.pricedCaseCount).toBe(0)
    expect(m.marginPct).toBeNull()
    expect(pricedCaseMargin([]).marginPct).toBeNull()
  })

  it("treats zero, negative and non-finite reimbursement as unpriced", () => {
    expect(isPricedCase({ totalReimbursement: 0 })).toBe(false)
    expect(isPricedCase({ totalReimbursement: -5 })).toBe(false)
    expect(isPricedCase({ totalReimbursement: Number.NaN })).toBe(false)
    expect(isPricedCase({ totalReimbursement: 0.01 })).toBe(true)
  })

  it("formats a missing margin as a dash, never 0%", () => {
    expect(formatPricedMarginPct(null)).toBe("—")
    expect(formatPricedMarginPct(0)).toBe("0.0%")
    expect(formatPricedMarginPct(-482.94)).toBe("-482.9%")
  })

  it("labels coverage", () => {
    expect(pricedCoverageLabel(2, 35)).toBe("2 of 35 cases priced")
    expect(pricedCoverageLabel(1, 1)).toBe("1 of 1 case priced")
  })
})
