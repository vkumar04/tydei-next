import { describe, it, expect } from "vitest"
import type { ReimbursementBasis } from "@/lib/case-costing/reimbursement-basis"
import {
  estimatedCoverageSuffix,
  formatBasisSplit,
  formatPricedMarginPct,
  isPricedCase,
  pricedCaseMargin,
  pricedCoverageLabel,
  reimbursementBasisCounts,
  reimbursementBasisSplit,
} from "@/lib/case-costing/priced-margin"
import {
  contractedMarginNote,
  estimatedCasesNote,
  reimbursementHeadline,
  reimbursementSplitNote,
} from "@/lib/case-costing/reimbursement-display"
import {
  estimatedFromLabel,
  reimbursementBasisKind,
} from "@/lib/case-costing/reimbursement-basis"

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

describe("reimbursementBasisSplit", () => {
  const cases = [
    c(100, 1_000, "stored"),
    c(200, 2_000, "linked"),
    c(300, 3_000, "name_matched"),
    c(400, 4_000, "pooled"),
    c(500, 5_000, "pooled"),
    c(600, 0, "none"),
    c(700, 0, "pooled"),
  ]

  it("sums contracted, estimated and unpriced amounts and counts", () => {
    expect(reimbursementBasisSplit(cases)).toEqual({
      caseCount: 7,
      pricedCaseCount: 5,
      pricedReimbursement: 15_000,
      pricedSpend: 1_500,
      contractedCaseCount: 3,
      contractedReimbursement: 6_000,
      contractedSpend: 600,
      contractedMargin: 5_400,
      contractedMarginPct: 90,
      estimatedCaseCount: 2,
      estimatedReimbursement: 9_000,
      estimatedSpend: 900,
      unpricedCaseCount: 2,
      unpricedSpend: 1_300,
    })
  })

  it("only the pooled basis is an estimate; stored, linked and name-matched are contracted", () => {
    expect(reimbursementBasisKind(1, "stored")).toBe("contracted")
    expect(reimbursementBasisKind(1, "linked")).toBe("contracted")
    expect(reimbursementBasisKind(1, "name_matched")).toBe("contracted")
    expect(reimbursementBasisKind(1, "pooled")).toBe("estimated")
    expect(reimbursementBasisKind(0, "pooled")).toBe("unpriced")
    expect(reimbursementBasisKind(Number.NaN, "stored")).toBe("unpriced")
    expect(reimbursementBasisKind(0, "none")).toBe("unpriced")
  })

  it("is the split pricedCaseMargin carries, and the two always reconcile", () => {
    const m = pricedCaseMargin(cases)
    expect(m.split).toEqual(reimbursementBasisSplit(cases))
    expect(m.pricedReimbursement).toBe(
      m.split.contractedReimbursement + m.split.estimatedReimbursement,
    )
    expect(m.pricedCaseCount).toBe(m.split.contractedCaseCount + m.split.estimatedCaseCount)
    expect(m.caseCount).toBe(m.pricedCaseCount + m.split.unpricedCaseCount)
    expect(m.pricedSpend).toBe(m.split.contractedSpend + m.split.estimatedSpend)
    expect(m.marginPct).toBeCloseTo(90, 9)
  })

  it("has no contracted margin % when nothing is contracted", () => {
    const split = reimbursementBasisSplit([c(400, 4_000, "pooled"), c(10, 0, "none")])
    expect(split.contractedMarginPct).toBeNull()
    expect(split.contractedReimbursement).toBe(0)
    expect(split.estimatedReimbursement).toBe(4_000)
  })

  it("counts priced cases by basis and files every unpriced case under none", () => {
    expect(reimbursementBasisCounts(cases)).toEqual({
      stored: 1,
      linked: 1,
      name_matched: 1,
      pooled: 2,
      none: 2,
    })
  })
})

describe("the contracted and estimated display", () => {
  const split = reimbursementBasisSplit([
    ...Array.from({ length: 33 }, () => c(1_000, 493_850 / 33, "name_matched")),
    ...Array.from({ length: 57 }, () => c(1_000, 812_793 / 57, "pooled")),
    c(1_000, 0, "none"),
  ])

  it("prints the headline as total, contracted and estimated", () => {
    expect(reimbursementHeadline(split)).toBe("$1.31M — $494K contracted · $813K estimated")
    expect(reimbursementSplitNote(split)).toBe("$494K contracted · $813K estimated")
    expect(formatBasisSplit(split, (n) => `$${Math.round(n)}`)).toBe(
      "$493850 contracted · $812793 estimated",
    )
  })

  it("adds the estimated count to a coverage label", () => {
    expect(
      `${pricedCoverageLabel(split.pricedCaseCount, split.caseCount)}${estimatedCoverageSuffix(split.estimatedCaseCount)}`,
    ).toBe("90 of 91 cases priced · 57 estimated")
    expect(estimatedCasesNote(57)).toBe("57 cases priced from another payor's contract")
    expect(estimatedCasesNote(1)).toBe("1 case priced from another payor's contract")
  })

  it("prints the contracted-only margin beside the priced margin", () => {
    expect(contractedMarginNote(split)).toBe("93.3% contracted only")
    expect(contractedMarginNote(reimbursementBasisSplit([c(400, 4_000, "pooled")]))).toBe(
      "no contracted cases",
    )
  })

  it("says nothing extra when no case is estimated", () => {
    const all = reimbursementBasisSplit([c(100, 1_000, "stored"), c(100, 2_000, "linked")])
    expect(reimbursementHeadline(all)).toBe("$3K")
    expect(reimbursementSplitNote(all)).toBeNull()
    expect(estimatedCoverageSuffix(0)).toBe("")
    expect(estimatedCasesNote(0)).toBeNull()
    expect(contractedMarginNote(all)).toBeNull()
  })

  it("labels a pooled case with the contract it was estimated from", () => {
    expect(estimatedFromLabel("Anthem Blue Cross")).toBe("estimated from Anthem Blue Cross")
    expect(estimatedFromLabel(null)).toBe("estimated")
  })
})
