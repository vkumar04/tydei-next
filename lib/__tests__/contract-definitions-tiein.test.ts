import { describe, it, expect } from "vitest"
import { contractTypeEarnsRebates } from "@/lib/contract-definitions"

describe("contract-types that earn rebates", () => {
  it("tie_in contracts earn rebates (Charles iMessage 2026-04-20)", () => {
    expect(contractTypeEarnsRebates("tie_in")).toBe(true)
  })
})
