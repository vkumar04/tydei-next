import { describe, it, expect } from "vitest"
import {
  asPercentFraction,
  readTierRebateAsFraction,
  toDisplayRebateValue,
  unwrapPercentFraction,
  type PercentFraction,
} from "@/lib/contracts/rebate-value-normalize"

describe("PercentFraction brand", () => {
  it("readTierRebateAsFraction wraps a raw Prisma fraction", () => {
    const tier = { rebateType: "percent_of_spend", rebateValue: 0.03 }
    const branded = readTierRebateAsFraction(tier)
    expect(branded).toBe(0.03)
    expect(unwrapPercentFraction(branded)).toBe(0.03)
  })

  it("asPercentFraction rejects nothing at runtime — protection is compile-time", () => {
    const v: PercentFraction = asPercentFraction(0.05)
    expect(v as number).toBe(0.05)
  })

  it("toDisplayRebateValue accepts both branded fraction and plain number", () => {
    const branded: PercentFraction = asPercentFraction(0.03)
    expect(toDisplayRebateValue("percent_of_spend", branded)).toBe(3)
    expect(toDisplayRebateValue("percent_of_spend", 0.03)).toBe(3)
  })

  it("dollar-denominated rebateTypes pass through unchanged", () => {
    const branded: PercentFraction = asPercentFraction(1500)
    expect(toDisplayRebateValue("fixed_rebate", branded)).toBe(1500)
    expect(toDisplayRebateValue("fixed_rebate", 1500)).toBe(1500)
  })

  it("readTierRebateAsFraction handles null rebateValue defensively", () => {
    const tier = { rebateType: "percent_of_spend", rebateValue: null }
    expect(readTierRebateAsFraction(tier)).toBe(0)
  })
})
