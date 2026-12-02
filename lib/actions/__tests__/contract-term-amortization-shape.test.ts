import { describe, it, expect } from "vitest"
import { buildScheduleForTerm } from "@/lib/contracts/tie-in-schedule"

describe("Wave D — inline symmetrical preview", () => {
  it("produces a non-empty schedule when capital / interest / term are set", () => {
    const schedule = buildScheduleForTerm({
      capitalCost: 120_000,
      downPayment: 20_000,
      interestRate: 0.06,
      termMonths: 12,
      paymentCadence: "monthly",
    })
    expect(schedule).toHaveLength(12)
    expect(schedule[0]!.openingBalance).toBe(100_000)
    expect(Math.abs(schedule[11]!.closingBalance)).toBeLessThan(0.01)
  })

  it("returns [] when required inputs are missing so the form shows empty state", () => {
    expect(
      buildScheduleForTerm({
        capitalCost: null,
        interestRate: 0.05,
        termMonths: 12,
        paymentCadence: "monthly",
      }),
    ).toEqual([])
    expect(
      buildScheduleForTerm({
        capitalCost: 100_000,
        interestRate: 0.05,
        termMonths: null,
        paymentCadence: "monthly",
      }),
    ).toEqual([])
  })
})

describe("Wave D — toggle flip seed (pure-function preview)", () => {
  it("symmetrical → custom: seeds from the engine when no custom rows yet", () => {
    const seed = buildScheduleForTerm({
      capitalCost: 60_000,
      interestRate: 0,
      termMonths: 6,
      paymentCadence: "monthly",
    })
    expect(seed).toHaveLength(6)
    for (const row of seed) {
      expect(row.amortizationDue).toBeCloseTo(10_000, 2)
    }
  })
})
