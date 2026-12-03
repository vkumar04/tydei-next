import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, it, expect } from "vitest"
import {
  creditPlanLabel,
  isUnlimitedCreditAllowance,
  monthlyCreditAllowanceLabel,
} from "@/lib/ai/credit-tiers"

describe("AI credit plan display", () => {
  it("shows the real monthly allowance", () => {
    expect(monthlyCreditAllowanceLabel({ tierId: "enterprise", monthlyCredits: 5000 })).toBe("5,000/mo")
    expect(monthlyCreditAllowanceLabel({ tierId: "starter", monthlyCredits: 500 })).toBe("500/mo")
  })

  it("calls only the unlimited tier unlimited, and prints any other allowance as stored", () => {
    expect(monthlyCreditAllowanceLabel({ tierId: "unlimited", monthlyCredits: 999999 })).toBe("Unlimited/mo")
    expect(monthlyCreditAllowanceLabel({ tierId: "enterprise", monthlyCredits: 1_000_000 })).toBe("1,000,000/mo")
    expect(isUnlimitedCreditAllowance({ tierId: "enterprise" })).toBe(false)
  })

  it("labels the plan from the tier id", () => {
    expect(creditPlanLabel("professional")).toBe("Professional")
    expect(creditPlanLabel("custom")).toBe("custom")
  })

  it("keeps hard-coded plan copy out of both credits tabs", () => {
    for (const portal of ["vendor", "facility"]) {
      const source = readFileSync(
        join(process.cwd(), "components", portal, "settings", "tabs", "ai-credits-tab.tsx"),
        "utf8",
      )
      expect(source).not.toMatch(/Unlimited\/mo/)
      expect(source).not.toMatch(/>\s*Enterprise\s*</)
      expect(source).toMatch(/monthlyCreditAllowanceLabel\(creditsData\)/)
    }
  })
})
