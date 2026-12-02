import { describe, it, expect } from "vitest"
import {
  calculateProposalScores,
  SCORE_WEIGHTS,
  type ProposalInput,
} from "../scoring"

function baseInput(partial: Partial<ProposalInput> = {}): ProposalInput {
  return {
    proposedAnnualSpend: 500_000,
    currentSpend: 500_000,
    priceVsMarket: 0,
    minimumSpend: 500_000,
    proposedRebateRate: 5,
    termYears: 1,
    exclusivity: false,
    marketShareCommitment: null,
    minimumSpendIsHighPct: false,
    priceProtection: false,
    paymentTermsNet60Or90: false,
    volumeDiscountAbove5Percent: false,
    ...partial,
  }
}

describe("calculateProposalScores — worked examples", () => {
  it("perfect-score proposal scores overall ≥ 9", () => {
    const s = calculateProposalScores(
      baseInput({
        proposedAnnualSpend: 400_000,
        currentSpend: 500_000,
        priceVsMarket: 10,
        minimumSpend: 100_000,
        termYears: 1,
        exclusivity: false,
        marketShareCommitment: null,
        minimumSpendIsHighPct: false,
        priceProtection: true,
        paymentTermsNet60Or90: true,
        volumeDiscountAbove5Percent: true,
      }),
    )
    expect(s.costSavings).toBe(10)
    expect(s.priceCompetitiveness).toBe(7.5)
    expect(s.rebateAttainability).toBe(10)
    expect(s.lockInRisk).toBe(10)
    expect(s.tco).toBe(10)
    expect(s.overall).toBeCloseTo(9.5, 5)
    expect(s.overall).toBeGreaterThanOrEqual(9)
  })

  it("decline proposal scores overall ≤ 3", () => {
    const s = calculateProposalScores(
      baseInput({
        proposedAnnualSpend: 100_000,
        currentSpend: 100_000,
        priceVsMarket: 10,
        minimumSpend: 1_000_000,
        termYears: 5,
        exclusivity: true,
        marketShareCommitment: 90,
        minimumSpendIsHighPct: true,
        priceProtection: false,
        paymentTermsNet60Or90: false,
        volumeDiscountAbove5Percent: false,
      }),
    )
    expect(s.costSavings).toBe(0)
    expect(s.priceCompetitiveness).toBe(7.5)
    expect(s.rebateAttainability).toBe(0.5)
    expect(s.lockInRisk).toBe(1)
    expect(s.tco).toBe(6)
    expect(s.overall).toBeCloseTo(2.65, 5)
    expect(s.overall).toBeLessThanOrEqual(3)
  })
})

describe("calculateProposalScores — clamp boundaries", () => {
  it("savingsPercent = 30 clamps costSavings to 10 (upper bound)", () => {
    const s = calculateProposalScores(
      baseInput({ proposedAnnualSpend: 350_000, currentSpend: 500_000 }),
    )
    expect(s.costSavings).toBe(10)
  })

  it("savingsPercent = -5 clamps costSavings to 0 (lower bound)", () => {
    const s = calculateProposalScores(
      baseInput({ proposedAnnualSpend: 525_000, currentSpend: 500_000 }),
    )
    expect(s.costSavings).toBe(0)
  })

  it("priceVsMarket = -20 clamps priceCompetitiveness to 0 (lower bound)", () => {
    const s = calculateProposalScores(baseInput({ priceVsMarket: -20 }))
    expect(s.priceCompetitiveness).toBe(0)
  })

  it("priceVsMarket = +20 clamps priceCompetitiveness to 10 (upper bound)", () => {
    const s = calculateProposalScores(baseInput({ priceVsMarket: 20 }))
    expect(s.priceCompetitiveness).toBe(10)
  })
})

describe("calculateProposalScores — lock-in penalty is additive", () => {
  it("termYears > 3 alone costs 2 points (score = 8)", () => {
    const s = calculateProposalScores(baseInput({ termYears: 4 }))
    expect(s.lockInRisk).toBe(8)
  })

  it("exclusivity alone costs 3 points (score = 7)", () => {
    const s = calculateProposalScores(baseInput({ exclusivity: true }))
    expect(s.lockInRisk).toBe(7)
  })

  it("marketShareCommitment > 70 alone costs 2 points (score = 8)", () => {
    const s = calculateProposalScores(
      baseInput({ marketShareCommitment: 75 }),
    )
    expect(s.lockInRisk).toBe(8)
  })

  it("marketShareCommitment exactly 70 does not penalize", () => {
    const s = calculateProposalScores(
      baseInput({ marketShareCommitment: 70 }),
    )
    expect(s.lockInRisk).toBe(10)
  })

  it("minimumSpendIsHighPct alone costs 2 points (score = 8)", () => {
    const s = calculateProposalScores(
      baseInput({ minimumSpendIsHighPct: true }),
    )
    expect(s.lockInRisk).toBe(8)
  })

  it("all four penalties stack to 9 → score = 1", () => {
    const s = calculateProposalScores(
      baseInput({
        termYears: 5,
        exclusivity: true,
        marketShareCommitment: 80,
        minimumSpendIsHighPct: true,
      }),
    )
    expect(s.lockInRisk).toBe(1)
  })

  it("penalty never drives score below 0", () => {
    const s = calculateProposalScores(
      baseInput({
        termYears: 10,
        exclusivity: true,
        marketShareCommitment: 100,
        minimumSpendIsHighPct: true,
      }),
    )
    expect(s.lockInRisk).toBeGreaterThanOrEqual(0)
  })
})

describe("calculateProposalScores — TCO", () => {
  it("baseline TCO (no extras) = 6", () => {
    const s = calculateProposalScores(baseInput())
    expect(s.tco).toBe(6)
  })

  it("all three TCO extras = 10 (capped)", () => {
    const s = calculateProposalScores(
      baseInput({
        priceProtection: true,
        paymentTermsNet60Or90: true,
        volumeDiscountAbove5Percent: true,
      }),
    )
    expect(s.tco).toBe(10)
  })

  it("priceProtection alone adds 2 (TCO = 8)", () => {
    const s = calculateProposalScores(baseInput({ priceProtection: true }))
    expect(s.tco).toBe(8)
  })
})

describe("calculateProposalScores — edge cases", () => {
  it("currentSpend = 0 → costSavings = 0 (no divide-by-zero)", () => {
    const s = calculateProposalScores(
      baseInput({ currentSpend: 0, proposedAnnualSpend: 100_000 }),
    )
    expect(s.costSavings).toBe(0)
    expect(Number.isFinite(s.overall)).toBe(true)
  })

  it("minimumSpend = 0 → rebateAttainability = 10 (trivially attainable)", () => {
    const s = calculateProposalScores(baseInput({ minimumSpend: 0 }))
    expect(s.rebateAttainability).toBe(10)
  })
})

describe("calculateProposalScores — overall is exact weighted sum", () => {
  it("matches hand-computed weighted formula for mid-tier scores", () => {
    const s = calculateProposalScores(
      baseInput({
        proposedAnnualSpend: 450_000,
        currentSpend: 500_000,
        priceVsMarket: 0,
        minimumSpend: 500_000,
      }),
    )
    expect(s.costSavings).toBe(5)
    expect(s.priceCompetitiveness).toBe(5)
    expect(s.rebateAttainability).toBe(5)
    expect(s.lockInRisk).toBe(10)
    expect(s.tco).toBe(6)

    const expected =
      SCORE_WEIGHTS.costSavings * s.costSavings +
      SCORE_WEIGHTS.priceCompetitiveness * s.priceCompetitiveness +
      SCORE_WEIGHTS.rebateAttainability * s.rebateAttainability +
      SCORE_WEIGHTS.lockInRisk * s.lockInRisk +
      SCORE_WEIGHTS.tco * s.tco
    expect(s.overall).toBeCloseTo(expected, 10)
    expect(s.overall).toBeCloseTo(5.9, 10)
  })

  it("weights sum to 1", () => {
    const total =
      SCORE_WEIGHTS.costSavings +
      SCORE_WEIGHTS.priceCompetitiveness +
      SCORE_WEIGHTS.rebateAttainability +
      SCORE_WEIGHTS.lockInRisk +
      SCORE_WEIGHTS.tco
    expect(total).toBeCloseTo(1, 10)
  })
})
