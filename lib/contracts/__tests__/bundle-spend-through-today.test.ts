import { describe, expect, it } from "vitest"
import { bundleCountedThroughLabel } from "@/lib/contracts/bundle-labels"
import { bundleMemberSpendWhere, type VendorMemberContracts } from "@/lib/contracts/bundle-compute"

const owner = { facilityId: "f1", contractFacilities: [] }
const start = new Date("2026-01-01T00:00:00Z")
const asOf = new Date("2026-12-11T15:00:00Z")

const members: [string, Parameters<typeof bundleMemberSpendWhere>[0], VendorMemberContracts | undefined][] = [
  ["contract member", { contractId: "c1", vendorId: null, contract: owner }, undefined],
  ["vendor member", { contractId: null, vendorId: "v1", contract: null }, undefined],
  [
    "vendor member without a contract",
    { contractId: null, vendorId: "v1", contract: null },
    { contractIds: [], uncontractedVendorIds: new Set(["v1"]) },
  ],
]

describe("bundleCountedThroughLabel", () => {
  it("says spend stops at today only while the window is open", () => {
    expect(bundleCountedThroughLabel(null, asOf)).toBe(", counted through today")
    expect(bundleCountedThroughLabel("2026-12-11T00:00:00Z", asOf)).toBe(", counted through today")
    expect(bundleCountedThroughLabel("2026-06-30T00:00:00Z", asOf)).toBe("")
  })
})

describe.each(members)("bundle spend dates: %s", (_label, member, vendorMembers) => {
  const dates = (from: Date | null, to: Date | null) =>
    bundleMemberSpendWhere(member, owner, "f1", from, to, asOf, vendorMembers)?.transactionDate

  it("stops at today inside an open window", () => {
    expect(dates(start, new Date("2026-12-31T00:00:00Z"))).toEqual({ gte: start, lte: asOf })
  })

  it("stops at the window end once the window has closed", () => {
    expect(dates(start, new Date("2026-06-30T00:00:00Z"))).toEqual({
      gte: start,
      lte: new Date("2026-06-30T23:59:59.999Z"),
    })
  })

  it("counts today's purchases on the window's last day", () => {
    expect(dates(start, new Date("2026-12-11T00:00:00Z"))).toEqual({ gte: start, lte: asOf })
  })

  it("stops at today when the bundle has no end date", () => {
    expect(dates(null, null)).toEqual({ lte: asOf })
  })
})
