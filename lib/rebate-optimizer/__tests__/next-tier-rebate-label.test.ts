import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import {
  nextTierRebateLabel,
  opportunityTierRateLabel,
} from "@/lib/rebate-optimizer/what-if"

const whatIf = (fixedRebateAmount: number | null, rebateValue: number) => ({
  method: "cumulative" as const,
  share: 1,
  tiers: [
    { tierNumber: 1, spendMin: 0, rebateValue: 0, fixedRebateAmount: null },
    { tierNumber: 2, spendMin: 1_000_000, rebateValue, fixedRebateAmount },
  ],
})

describe("nextTierRebateLabel", () => {
  it("rounds the engine's percent instead of printing float noise", () => {
    expect(
      nextTierRebateLabel({ nextTierNumber: 2, nextRebateRate: 0.035 * 100, whatIf: whatIf(null, 0.035 * 100) }),
    ).toBe("3.5% rebate")
    expect(
      nextTierRebateLabel({ nextTierNumber: 2, nextRebateRate: 2.25, whatIf: whatIf(null, 2.25) }),
    ).toBe("2.25% rebate")
  })

  it("shows a fixed-dollar tier as dollars, not 0%", () => {
    expect(
      nextTierRebateLabel({ nextTierNumber: 2, nextRebateRate: 0, whatIf: whatIf(7_500, 0) }),
    ).toBe("$7,500 flat rebate")
  })

  it("the tier list and calculator label round the same way", () => {
    expect(opportunityTierRateLabel(0.035 * 100, null)).toBe("3.5%")
    expect(opportunityTierRateLabel(2, null)).toBe("2%")
    expect(opportunityTierRateLabel(0, 5_000)).toBe("$5,000 flat")
  })

  it("the scenario builder uses it", () => {
    const src = readFileSync(
      join(process.cwd(), "components/facility/rebate-optimizer/scenario-builder.tsx"),
      "utf8",
    )
    expect(src).toContain("nextTierRebateLabel(selected)")
    expect(src).not.toContain("{selected.nextRebateRate}%")
  })
})
