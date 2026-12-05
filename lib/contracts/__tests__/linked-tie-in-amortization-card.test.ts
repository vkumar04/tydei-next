import { describe, expect, it } from "vitest"
import {
  amortizationCardFigures,
  emptyCapitalScheduleResult,
} from "@/lib/contracts/capital-schedule-types"

describe("amortizationCardFigures", () => {
  const base = {
    ...emptyCapitalScheduleResult("tie_in"),
    hasSchedule: true,
    capitalCost: 50_000,
    financedPrincipal: 50_000,
    rebateAppliedToCapital: 60_000,
    paymentsAppliedToCapital: 5_000,
    paidToDate: 65_000,
    remainingBalance: 0,
    projectedEndOfTermBalance: 0,
  }

  it("shows a linked tie-in's own balance without the rebates that pay down the capital contract", () => {
    const figures = amortizationCardFigures({
      ...base,
      linkedCapitalContract: { id: "cap-1", name: "STK-2024-CAP" },
    })
    expect(figures.rebateAppliedToCapital).toBeNull()
    expect(figures.projectedEndOfTermBalance).toBeNull()
    expect(figures.paidToDate).toBe(5_000)
    expect(figures.remainingBalance).toBe(45_000)
    expect(figures.balanceDue).toBe(45_000)
  })

  it("keeps every figure for a tie-in that is not linked", () => {
    const figures = amortizationCardFigures(base)
    expect(figures.rebateAppliedToCapital).toBe(60_000)
    expect(figures.paidToDate).toBe(65_000)
    expect(figures.remainingBalance).toBe(0)
    expect(figures.balanceDue).toBe(0)
    expect(figures.projectedEndOfTermBalance).toBe(0)
  })
})
