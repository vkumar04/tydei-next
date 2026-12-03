import { describe, it, expect } from "vitest"
import {
  CREDIT_TIER_LIMITS,
  DEFAULT_CREDIT_TIER,
  creditGrant,
  creditTierLimit,
  isOverTierLimit,
} from "@/lib/ai/credit-tiers"

describe("AI credit tiers", () => {
  it("keeps the published allowances", () => {
    expect(CREDIT_TIER_LIMITS).toEqual({
      starter: 500,
      professional: 2000,
      enterprise: 5000,
      unlimited: 999999,
    })
  })

  it("grants exactly the tier limit", () => {
    expect(creditGrant()).toEqual({ tierId: DEFAULT_CREDIT_TIER, monthlyCredits: 5000 })
    for (const tier of Object.keys(CREDIT_TIER_LIMITS) as (keyof typeof CREDIT_TIER_LIMITS)[]) {
      expect(creditGrant(tier).monthlyCredits).toBe(creditTierLimit(tier))
    }
  })

  it("flags a stored allowance above its tier limit", () => {
    expect(isOverTierLimit({ tierId: "enterprise", monthlyCredits: 1_000_000 })).toBe(true)
    expect(isOverTierLimit({ tierId: "enterprise", monthlyCredits: 5000 })).toBe(false)
    expect(isOverTierLimit({ tierId: "starter", monthlyCredits: 200 })).toBe(false)
  })
})
