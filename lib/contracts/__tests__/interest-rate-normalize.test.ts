import { describe, it, expect } from "vitest"
import {
  toDisplayInterestRate,
  fromDisplayInterestRate,
  normalizeAIInterestRate,
} from "@/lib/contracts/interest-rate-normalize"
import { buildTieInAmortizationSchedule } from "@/lib/rebates/engine/amortization"

describe("interest-rate-normalize", () => {
  describe("toDisplayInterestRate", () => {
    it("converts fraction → whole-percent", () => {
      expect(toDisplayInterestRate(0.04)).toBe(4)
      expect(toDisplayInterestRate(0.0525)).toBe(5.25)
      expect(toDisplayInterestRate(0)).toBe(0)
    })

    it("rounds away floating-point fuzz", () => {
      expect(toDisplayInterestRate(0.035)).toBe(3.5)
    })
  })

  describe("fromDisplayInterestRate", () => {
    it("converts whole-percent → fraction", () => {
      expect(fromDisplayInterestRate(4)).toBe(0.04)
      expect(fromDisplayInterestRate(5.25)).toBe(0.0525)
      expect(fromDisplayInterestRate(0)).toBe(0)
    })

    it("round-trips with toDisplayInterestRate", () => {
      for (const fraction of [0, 0.01, 0.04, 0.0525, 0.1]) {
        expect(fromDisplayInterestRate(toDisplayInterestRate(fraction))).toBe(
          fraction,
        )
      }
    })
  })

  describe("normalizeAIInterestRate", () => {
    it("divides values > 1 by 100 (whole-percent input)", () => {
      expect(normalizeAIInterestRate(4)).toBe(0.04)
      expect(normalizeAIInterestRate(5.25)).toBe(0.0525)
      expect(normalizeAIInterestRate(12)).toBe(0.12)
    })

    it("passes fractional values through unchanged", () => {
      expect(normalizeAIInterestRate(0.04)).toBe(0.04)
      expect(normalizeAIInterestRate(0.5)).toBe(0.5)
      expect(normalizeAIInterestRate(1)).toBe(1)
    })

    it("collapses null/undefined to 0", () => {
      expect(normalizeAIInterestRate(null)).toBe(0)
      expect(normalizeAIInterestRate(undefined)).toBe(0)
    })
  })

  describe("engine sanity on fraction input", () => {
    it("produces ~4% APR / quarter on Charles's tie-in contract", () => {
      const schedule = buildTieInAmortizationSchedule({
        capitalCost: 900_000,
        interestRate: 0.04,
        termMonths: 60,
        period: "quarterly",
      })
      expect(schedule.length).toBe(20)
      const row1 = schedule[0]!
      expect(row1.openingBalance).toBe(900_000)
      expect(Math.abs(row1.interestCharge - 9_000)).toBeLessThan(0.5)
    })

    it("produces the inflated 100%-per-period result if given the un-normalized value", () => {
      const schedule = buildTieInAmortizationSchedule({
        capitalCost: 900_000,
        interestRate: 4,
        termMonths: 60,
        period: "quarterly",
      })
      const row1 = schedule[0]!
      expect(row1.interestCharge).toBeCloseTo(900_000, 0)
    })
  })
})
