import { describe, it, expect } from "vitest"
import {
  bundleWeightTotal,
  validateBundleMembers,
} from "@/lib/contracts/bundle-member-validation"

describe("validateBundleMembers", () => {
  it("requires proportional weights to add up to 100", () => {
    expect(
      validateBundleMembers("proportional", [
        { contractId: "a", weightPercent: 60, minimumSpend: 100 },
        { contractId: "b", weightPercent: 30, minimumSpend: 100 },
      ]),
    ).toMatch(/add up to 100% \(currently 90%\)/)
    expect(
      validateBundleMembers("proportional", [
        { contractId: "a", weightPercent: 33.33, minimumSpend: 100 },
        { contractId: "b", weightPercent: 33.33, minimumSpend: 100 },
        { contractId: "c", weightPercent: 33.34, minimumSpend: 100 },
      ]),
    ).toBeNull()
  })

  it("requires a minimum spend on every proportional member", () => {
    expect(
      validateBundleMembers("proportional", [
        { contractId: "a", weightPercent: 50, minimumSpend: 100 },
        { contractId: "b", weightPercent: 50, minimumSpend: 0 },
      ]),
    ).toMatch(/Member 2: proportional members need a minimum spend/)
  })

  it("refuses the same contract twice", () => {
    expect(
      validateBundleMembers("all_or_nothing", [
        { contractId: "a" },
        { contractId: "a" },
      ]),
    ).toMatch(/only once/)
  })

  it("refuses the same vendor twice in a cross-vendor bundle and needs a rebate %", () => {
    expect(
      validateBundleMembers("cross_vendor", [
        { vendorId: "v", rebateContribution: 1 },
        { vendorId: "v", rebateContribution: 2 },
      ]),
    ).toMatch(/only once/)
    expect(validateBundleMembers("cross_vendor", [{ vendorId: "v" }])).toMatch(/rebate %/)
  })

  it("requires a contract on contract-based modes", () => {
    expect(validateBundleMembers("all_or_nothing", [{ vendorId: "v" }])).toMatch(/pick a contract/)
  })

  it("sums weights without float drift", () => {
    expect(bundleWeightTotal([{ weightPercent: 0.1 }, { weightPercent: 0.2 }])).toBe(0.3)
  })
})
