import { describe, it, expect } from "vitest"
import { evaluateBundle, type BundleMemberInput } from "@/lib/contracts/bundle-evaluate"
import { deriveBundleShortfalls } from "@/lib/contracts/bundle-shortfalls"

const member = (over: Partial<BundleMemberInput>): BundleMemberInput => ({
  memberId: "m",
  contractId: null,
  vendorId: null,
  contractName: null,
  vendorName: null,
  minimumSpend: 0,
  weightPercent: 0,
  rebateContribution: null,
  currentSpend: 0,
  ...over,
})

const rates = {
  baseRate: 2,
  bonusRate: 1,
  acceleratorMultiplier: 1.5,
  facilityBonusRate: null,
}

describe("evaluateBundle", () => {
  it("all-or-nothing pays the bundle rate on total spend and names short members", () => {
    const ok = evaluateBundle("all_or_nothing", rates, [
      member({ memberId: "a", contractId: "c1", contractName: "Alpha", minimumSpend: 100, currentSpend: 110 }),
      member({ memberId: "b", contractId: "c2", contractName: "Beta", minimumSpend: 100, currentSpend: 100 }),
    ])
    expect(ok.summary.complianceStatus).toBe("compliant")
    expect(ok.summary.rebateEarned).toBeCloseTo(210 * 0.02)
    expect(ok.summary.membersBelowMinimum).toBe(0)

    const short = evaluateBundle("all_or_nothing", rates, [
      member({ memberId: "a", contractId: "c1", contractName: "Alpha", minimumSpend: 100, currentSpend: 40 }),
      member({ memberId: "b", contractId: "c2", contractName: "Beta", minimumSpend: 100, currentSpend: 150 }),
    ])
    expect(short.summary.complianceStatus).toBe("non_compliant")
    expect(short.summary.rebateEarned).toBe(0)
    expect(short.members.map((m) => [m.label, m.shortfall, m.compliant])).toEqual([
      ["Alpha", 60, false],
      ["Beta", 0, true],
    ])
  })

  it("proportional reports weighted compliance and keeps per-member spend vs minimum", () => {
    const r = evaluateBundle("proportional", { ...rates, baseRate: 4 }, [
      member({ memberId: "a", contractId: "c1", contractName: "Alpha", minimumSpend: 1000, currentSpend: 500, weightPercent: 50 }),
      member({ memberId: "b", contractId: "c2", contractName: "Beta", minimumSpend: 1000, currentSpend: 1500, weightPercent: 50 }),
    ])
    expect(r.summary.overallCompliancePercent).toBeCloseTo(75)
    expect(r.summary.complianceStatus).toBe("partial")
    expect(r.summary.rebateEarned).toBeCloseTo(2000 * 0.03)
    expect(r.members[0]!.shortfall).toBe(500)
    expect(r.summary.membersBelowMinimum).toBe(1)
  })

  it("cross-vendor labels vendor-only members with the vendor name, never the id", () => {
    const r = evaluateBundle("cross_vendor", { ...rates, facilityBonusRate: 1 }, [
      member({ memberId: "a", vendorId: "v1", vendorName: "Arthrex", minimumSpend: 100, currentSpend: 200, rebateContribution: 2 }),
      member({ memberId: "b", vendorId: "v2", vendorName: "Smith & Nephew", minimumSpend: 500, currentSpend: 200, rebateContribution: 1 }),
    ])
    expect(r.members.map((m) => m.label)).toEqual(["Arthrex", "Smith & Nephew"])
    expect(r.crossVendor?.perVendor.map((v) => v.vendorName)).toEqual(["Arthrex", "Smith & Nephew"])
    expect(r.members.map((m) => m.rebate)).toEqual([4, 0])
    expect(r.summary.complianceStatus).toBe("partial")
    expect(r.summary.facilityBonus).toBe(0)
  })
})

describe("deriveBundleShortfalls", () => {
  it("compares proportional members' spend with their own minimums, not rebate dollars", () => {
    const status = evaluateBundle("proportional", { ...rates, baseRate: 4 }, [
      member({ memberId: "a", contractId: "c1", contractName: "Alpha", minimumSpend: 1000, currentSpend: 500, weightPercent: 60 }),
      member({ memberId: "b", contractId: "c2", contractName: "Beta", minimumSpend: 1000, currentSpend: 1500, weightPercent: 40 }),
      member({ memberId: "c", contractId: "c3", contractName: "Gamma", minimumSpend: 0, currentSpend: 0, weightPercent: 0 }),
    ])
    const r = deriveBundleShortfalls({ bundleId: "b1", bundleLabel: "Bundle", status })
    expect(r.memberCount).toBe(3)
    expect(r.shortfallCount).toBe(1)
    expect(r.largestShortfall).toBe(500)
    expect(r.members.map((m) => [m.entityName, m.currentSpend, m.minimumSpend])).toEqual([
      ["Alpha", 500, 1000],
      ["Beta", 1500, 1000],
      ["Gamma", 0, 0],
    ])
  })

  it("keeps all-or-nothing members' real spend, not min minus shortfall", () => {
    const status = evaluateBundle("all_or_nothing", rates, [
      member({ memberId: "a", contractId: "c1", contractName: "Alpha", minimumSpend: 100, currentSpend: 400 }),
      member({ memberId: "b", contractId: "c2", contractName: "Beta", minimumSpend: 100, currentSpend: 30 }),
    ])
    const r = deriveBundleShortfalls({ bundleId: "b1", bundleLabel: "Bundle", status })
    expect(r.members.map((m) => m.currentSpend)).toEqual([400, 30])
    expect(r.shortfallCount).toBe(1)
  })

  it("shows a proportional member with no minimum as not met, matching the math that gives it no credit", () => {
    const r = evaluateBundle("proportional", rates, [
      member({ memberId: "a", contractId: "c1", minimumSpend: 100, currentSpend: 100, weightPercent: 50 }),
      member({ memberId: "b", contractId: "c2", minimumSpend: 0, currentSpend: 500, weightPercent: 50 }),
    ])
    expect(r.proportional?.overallCompliance).toBeCloseTo(0.5)
    expect(r.members.map((m) => m.compliant)).toEqual([true, false])
    expect(r.summary.complianceStatus).toBe("partial")
  })

  it("treats sub-cent float noise as met", () => {
    const r = evaluateBundle("proportional", rates, [
      member({ memberId: "a", contractId: "c1", minimumSpend: 0.3, currentSpend: 0.1 + 0.2, weightPercent: 70 }),
      member({ memberId: "b", contractId: "c2", minimumSpend: 100, currentSpend: 100 - 1e-10, weightPercent: 30 }),
    ])
    expect(r.members.every((m) => m.compliant)).toBe(true)
    expect(r.summary.membersBelowMinimum).toBe(0)
    expect(r.summary.complianceStatus).toBe("compliant")
  })

  it("uses the same half-cent tolerance as the payout math in every mode", () => {
    const near = { minimumSpend: 100_000, currentSpend: 99_999.998 }
    const aon = evaluateBundle("all_or_nothing", rates, [
      member({ memberId: "a", contractId: "c1", ...near }),
    ])
    expect(aon.members[0]?.compliant).toBe(true)
    expect(aon.summary.complianceStatus).toBe("compliant")
    expect(aon.summary.rebateEarned).toBeGreaterThan(0)

    const prop = evaluateBundle("proportional", rates, [
      member({ memberId: "a", contractId: "c1", weightPercent: 100, ...near }),
    ])
    expect(prop.members[0]?.compliant).toBe(true)
    expect(prop.summary.complianceStatus).toBe("compliant")
    expect(prop.proportional?.overallCompliance).toBe(1)

    const cv = evaluateBundle("cross_vendor", { ...rates, facilityBonusRate: 1 }, [
      member({ memberId: "a", vendorId: "v1", rebateContribution: 2, ...near }),
    ])
    expect(cv.members[0]?.compliant).toBe(true)
    expect(cv.members[0]?.rebate).toBeGreaterThan(0)
    expect(cv.summary.complianceStatus).toBe("compliant")
  })

  it("counts a proportional member with no minimum in membersBelowMinimum, like its compliant flag", () => {
    const r = evaluateBundle("proportional", rates, [
      member({ memberId: "a", contractId: "c1", minimumSpend: 100, currentSpend: 100, weightPercent: 50 }),
      member({ memberId: "b", contractId: "c2", minimumSpend: 0, currentSpend: 500, weightPercent: 50 }),
    ])
    expect(r.summary.membersBelowMinimum).toBe(r.members.filter((m) => !m.compliant).length)
    expect(r.summary.membersBelowMinimum).toBe(1)
  })
})
