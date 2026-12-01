import { describe, it, expect } from "vitest"
import {
  contractsOwnedByVendor,
  contractOwnershipWhereVendor,
  contractDivisionVisibleWhere,
  optionalContractVisibleWhere,
  pendingContractDivisionVisibleWhere,
  scopeContractWhereToFacility,
  vendorOwnershipWhere,
} from "@/lib/actions/contracts-vendor-auth"

const OWN = { OR: [{ vendorId: "v1" }, { additionalVendorIds: { has: "v1" } }] }

describe("contracts-vendor-auth", () => {
  it("contractsOwnedByVendor scopes by primary vendorId OR grouped membership", () => {
    expect(contractsOwnedByVendor("v1", undefined)).toEqual(OWN)
    expect(vendorOwnershipWhere("v1")).toEqual(OWN)
  })

  it("contractOwnershipWhereVendor AND-composes the id with the ownership scope", () => {
    expect(contractOwnershipWhereVendor("c1", "v1", undefined)).toEqual({
      AND: [{ id: "c1" }, OWN],
    })
  })

  it("never scopes by bare vendorId (grouped-membership branch always present)", () => {
    const where = contractsOwnedByVendor("v9", undefined)
    expect(where.OR).toContainEqual({ additionalVendorIds: { has: "v9" } })
  })

  it("divisionIds undefined adds no division predicate", () => {
    expect(contractDivisionVisibleWhere("v1", undefined)).toBeUndefined()
    expect(contractsOwnedByVendor("v1", undefined)).toEqual(OWN)
  })

  it("divisionIds [] still sees division-less and other-vendor-primary contracts", () => {
    expect(contractsOwnedByVendor("v1", [])).toEqual({
      AND: [OWN, { OR: [{ vendorDivisionId: null }, { vendorId: { not: "v1" } }] }],
    })
  })

  it("divisionIds [..] admits own divisions plus division-less contracts", () => {
    expect(contractsOwnedByVendor("v1", ["d1", "d2"])).toEqual({
      AND: [
        OWN,
        {
          OR: [
            { vendorDivisionId: null },
            { vendorDivisionId: { in: ["d1", "d2"] } },
            { vendorId: { not: "v1" } },
          ],
        },
      ],
    })
  })

  it("contractOwnershipWhereVendor with divisions keeps id + ownership + division", () => {
    expect(contractOwnershipWhereVendor("c1", "v1", ["d1"])).toEqual({
      AND: [{ id: "c1" }, contractsOwnedByVendor("v1", ["d1"])],
    })
  })

  it("pendingContractDivisionVisibleWhere mirrors the null-visible-to-all rule", () => {
    expect(pendingContractDivisionVisibleWhere(undefined)).toEqual({})
    expect(pendingContractDivisionVisibleWhere([])).toEqual({ vendorDivisionId: null })
    expect(pendingContractDivisionVisibleWhere(["d1"])).toEqual({
      OR: [{ vendorDivisionId: null }, { vendorDivisionId: { in: ["d1"] } }],
    })
  })

  it("optionalContractVisibleWhere keeps contract-less rows and scopes linked ones", () => {
    expect(optionalContractVisibleWhere("v1", undefined)).toEqual({})
    expect(optionalContractVisibleWhere("v1", ["d1"])).toEqual({
      OR: [{ contractId: null }, { contract: contractsOwnedByVendor("v1", ["d1"]) }],
    })
  })

  describe("scopeContractWhereToFacility", () => {
    const base = contractsOwnedByVendor("v1", undefined)

    it("returns the base unchanged for undefined / 'all' (all-facilities view)", () => {
      expect(scopeContractWhereToFacility(base, undefined)).toBe(base)
      expect(scopeContractWhereToFacility(base, "all")).toBe(base)
    })

    it("AND-narrows to a single facility", () => {
      expect(scopeContractWhereToFacility(base, "f1")).toEqual({
        AND: [OWN, { facilityId: "f1" }],
      })
    })

    it("preserves a division-scoped base when narrowing by facility", () => {
      const scoped = contractsOwnedByVendor("v1", ["d1"])
      expect(scopeContractWhereToFacility(scoped, "f1")).toEqual({
        AND: [scoped, { facilityId: "f1" }],
      })
    })
  })
})
