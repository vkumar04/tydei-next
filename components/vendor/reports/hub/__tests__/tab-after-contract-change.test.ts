import { describe, it, expect } from "vitest"
import { tabAfterContractChange } from "@/components/vendor/reports/hub/vendor-reports-tab-router"

describe("tabAfterContractChange", () => {
  it("stays on Overview when a contract is picked there", () => {
    expect(tabAfterContractChange("overview", ["usage", "overview", "calculations"], "usage")).toBe("overview")
  })

  it("stays on Calculations when a contract is picked there", () => {
    expect(tabAfterContractChange("calculations", ["usage", "overview", "calculations"], "usage")).toBe("calculations")
  })

  it("moves a per-type tab that no longer applies to the contract's own type", () => {
    expect(tabAfterContractChange("capital", ["usage", "overview", "calculations"], "usage")).toBe("usage")
  })

  it("falls back to Overview when the contract has no type tab", () => {
    expect(tabAfterContractChange("capital", ["overview", "calculations"], undefined)).toBe("overview")
  })
})
