import { surgeonMarginPct } from "../priced-margin"
import { describe, it, expect } from "vitest"
import {
  aggregateSurgeonComparison,
  procedureAvgMarginPerPricedCase,
  vendorSwitchScenario,
  type SurgeonComparisonCase,
} from "@/lib/case-costing/surgeon-comparison"
import { pricedCaseMargin } from "@/lib/case-costing/priced-margin"

const c = (
  surgeonName: string | null,
  totalSpend: number,
  totalReimbursement: number,
  primaryCptCode = "27447",
): SurgeonComparisonCase => ({
  surgeonName,
  primaryCptCode,
  totalSpend,
  totalReimbursement,
  reimbursementBasis: "stored",
  supplyCompliance: {
    totalSupplySpend: totalSpend,
    onContractSpend: totalSpend,
    offContractSpend: 0,
    compliancePercent: 100,
  },
})

const cases = [
  c("A", 1_000, 4_000),
  c("A", 3_000, 0),
  c("B", 2_000, 0),
  c("B", 2_500, 0),
  c("C", 500, 2_000),
  c("C", 700, 0, "29881"),
]

describe("aggregateSurgeonComparison", () => {
  const rows = aggregateSurgeonComparison(cases, "27447")
  const row = (name: string) => rows.find((r) => r.surgeonName === name)!

  it("measures margin % and margin dollars on priced cases, spend on all cases", () => {
    expect(row("A").totalCases).toBe(2)
    expect(row("A").pricedCases).toBe(1)
    expect(row("A").avgSpendPerCase).toBe(2_000)
    expect(row("A").marginPercent).toBeNull()
    expect(row("A").avgMarginPerPricedCase).toBe(3_000)
  })

  it("returns null, not 0, for a surgeon with no priced case", () => {
    expect(row("B").pricedCases).toBe(0)
    expect(row("B").marginPercent).toBeNull()
    expect(row("B").avgMarginPerPricedCase).toBeNull()
  })

  it("matches the canonical reducer per surgeon", () => {
    for (const r of rows) {
      const expected = pricedCaseMargin(
        cases.filter((x) => x.surgeonName === r.surgeonName && x.primaryCptCode === "27447"),
      )
      expect(r.marginPercent).toBe(
        surgeonMarginPct(expected.marginPct, expected.pricedCaseCount),
      )
      expect(r.pricedCases).toBe(expected.pricedCaseCount)
    }
  })

  it("only counts the selected procedure", () => {
    expect(row("C").totalCases).toBe(1)
    expect(aggregateSurgeonComparison(cases, "")).toEqual([])
  })

  it("benchmarks margin per priced case across the procedure", () => {
    expect(procedureAvgMarginPerPricedCase(cases, "27447")).toBe((3_000 + 1_500) / 2)
    expect(procedureAvgMarginPerPricedCase(cases, "29881")).toBeNull()
  })
})

describe("vendorSwitchScenario", () => {
  const rows = aggregateSurgeonComparison(cases, "27447")
  const row = (name: string) => rows.find((r) => r.surgeonName === name)!

  it("computes no margin improvement from a missing margin", () => {
    const toUnpriced = vendorSwitchScenario(row("A"), row("B"))
    expect(toUnpriced.marginImprovement).toBeNull()
    const fromUnpriced = vendorSwitchScenario(row("B"), row("C"))
    expect(fromUnpriced.marginImprovement).toBeNull()
    expect(fromUnpriced.spendDiff).toBe(2_250 - 500)
    expect(fromUnpriced.savingsOverCases).toBe((2_250 - 500) * 2)
  })

  it("is the difference in margin points when both sides are priced", () => {
    const s = vendorSwitchScenario(row("A"), row("C"))
    expect(s.marginImprovement).toBeCloseTo(0, 9)
    expect(s.spendDiff).toBe(1_500)
    expect(s.savingsOverCases).toBe(3_000)
  })
})
