import { describe, it, expect } from "vitest"
import type { ReimbursementBasis } from "@/lib/case-costing/reimbursement-basis"
import {
  formatPricedMarginPct,
  isPricedCase,
  pricedCaseMargin,
  pricedCoverageLabel,
  reimbursementBasisCounts,
} from "@/lib/case-costing/priced-margin"
import { basisCountsLabel } from "@/lib/case-costing/reimbursement-display"

const c = (
  totalSpend: number,
  totalReimbursement: number,
  reimbursementBasis: ReimbursementBasis = "stored",
) => ({ totalSpend, totalReimbursement, reimbursementBasis })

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

describe("unpriced cases and basis counts", () => {
  const cases = [
    c(100, 1_000, "stored"),
    c(200, 2_000, "linked"),
    c(300, 3_000, "name_matched"),
    c(600, 0, "none"),
    c(700, 0, "name_matched"),
  ]

  it("carries the unpriced count and spend beside the priced totals", () => {
    const m = pricedCaseMargin(cases)
    expect(m.pricedCaseCount).toBe(3)
    expect(m.pricedReimbursement).toBe(6_000)
    expect(m.pricedSpend).toBe(600)
    expect(m.unpricedCaseCount).toBe(2)
    expect(m.unpricedSpend).toBe(1_300)
    expect(m.caseCount).toBe(m.pricedCaseCount + m.unpricedCaseCount)
    expect(m.marginPct).toBeCloseTo(90, 9)
    expect(m).not.toHaveProperty("split")
  })

  it("counts priced cases by basis and files every unpriced case under none", () => {
    expect(reimbursementBasisCounts(cases)).toEqual({
      stored: 1,
      linked: 1,
      name_matched: 1,
      none: 2,
    })
  })

  it("prints the basis counts without an estimated bucket", () => {
    expect(basisCountsLabel(reimbursementBasisCounts(cases))).toBe(
      "1 actual · 1 linked · 1 name-matched",
    )
    expect(basisCountsLabel(reimbursementBasisCounts([c(1, 0, "none")]))).toBeNull()
  })

  it("has no estimated helpers left", async () => {
    const margin: Record<string, unknown> = await import("@/lib/case-costing/priced-margin")
    const display: Record<string, unknown> = await import("@/lib/case-costing/reimbursement-display")
    const basis: Record<string, unknown> = await import("@/lib/case-costing/reimbursement-basis")
    for (const name of ["reimbursementBasisSplit", "estimatedCoverageSuffix", "hasEstimatedReimbursement", "formatBasisSplit"]) {
      expect.soft(margin[name], name).toBeUndefined()
    }
    for (const name of ["reimbursementHeadline", "reimbursementSplitNote", "contractedMarginNote", "estimatedCasesNote"]) {
      expect.soft(display[name], name).toBeUndefined()
    }
    for (const name of ["reimbursementBasisKind", "estimatedFromLabel"]) {
      expect.soft(basis[name], name).toBeUndefined()
    }
    expect(Object.keys(basis.REIMBURSEMENT_BASIS_LABELS as object)).toEqual([
      "stored",
      "linked",
      "name_matched",
      "none",
    ])
  })
})
