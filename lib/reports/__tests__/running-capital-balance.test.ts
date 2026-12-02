import { describe, it, expect } from "vitest"
import { computeRunningCapitalBalances } from "@/lib/reports/running-capital-balance"

describe("computeRunningCapitalBalances", () => {
  it("anchors the newest period to the remaining balance and walks older periods up", () => {
    const periods = [
      { periodStart: "2026-05-01", paymentActual: 0, rebateEarned: 10_000 },
      { periodStart: "2026-04-01", paymentActual: 0, rebateEarned: 12_000 },
    ]
    const balances = computeRunningCapitalBalances(periods, 4_000_000)
    expect(balances).toEqual([4_000_000, 4_010_000])
  })

  it("counts both logged payments and earned rebate as capital paydown", () => {
    const periods = [
      { periodStart: "2026-02-01", paymentActual: 5_000, rebateEarned: 3_000 },
      { periodStart: "2026-01-01", paymentActual: 1_000, rebateEarned: 0 },
    ]
    expect(computeRunningCapitalBalances(periods, 100_000)).toEqual([
      100_000, 108_000,
    ])
  })

  it("returns the remaining balance for a single period", () => {
    expect(
      computeRunningCapitalBalances(
        [{ periodStart: "2026-03-01", paymentActual: 0, rebateEarned: 9_000 }],
        250_000,
      ),
    ).toEqual([250_000])
  })

  it("orders by date regardless of input order (oldest gets the highest balance)", () => {
    const periods = [
      { periodStart: "2026-01-01", paymentActual: 0, rebateEarned: 4_000 },
      { periodStart: "2026-03-01", paymentActual: 0, rebateEarned: 1_000 },
      { periodStart: "2026-02-01", paymentActual: 0, rebateEarned: 2_000 },
    ]
    expect(computeRunningCapitalBalances(periods, 50_000)).toEqual([
      53_000, 50_000, 51_000,
    ])
  })

  it("returns [] for no periods", () => {
    expect(computeRunningCapitalBalances([], 100_000)).toEqual([])
  })
})
