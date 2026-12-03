import { describe, it, expect } from "vitest"
import { Prisma } from "@/lib/generated/prisma/client"
import { matchesWhere } from "@/tests/helpers/match-where"
import {
  contractsOwnedByVendor,
  contractOwnershipWhereVendor,
  contractDivisionVisibleSql,
  contractDivisionVisibleWhere,
  contractsPrimaryOwnedByVendor,
  invoiceDivisionVisibleWhere,
  primaryContractOwnershipWhereVendor,
  optionalContractVisibleWhere,
  purchaseOrderLinesVisibleWhere,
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

  describe("primary-vendor detail scope", () => {
    const rows = [
      { id: "own-div", vendorId: "v1", additionalVendorIds: ["v2"], vendorDivisionId: "d1" },
      { id: "own-other-div", vendorId: "v1", additionalVendorIds: ["v2"], vendorDivisionId: "d2" },
      { id: "own-shared", vendorId: "v1", additionalVendorIds: [], vendorDivisionId: null },
      { id: "secondary", vendorId: "v2", additionalVendorIds: ["v1"], vendorDivisionId: "dx" },
      { id: "foreign", vendorId: "v3", additionalVendorIds: [], vendorDivisionId: null },
    ]
    const visible = (where: Record<string, unknown>) =>
      rows.filter((r) => matchesWhere(r, where)).map((r) => r.id)

    it("admits only contracts where the caller is the primary vendor", () => {
      expect(visible(contractsPrimaryOwnedByVendor("v1", undefined))).toEqual([
        "own-div",
        "own-other-div",
        "own-shared",
      ])
      expect(primaryContractOwnershipWhereVendor("c1", "v1", undefined)).toEqual({
        AND: [{ id: "c1" }, { vendorId: "v1" }],
      })
    })

    it("applies the division filter to the primary vendor's grouped contracts too", () => {
      expect(visible(contractsPrimaryOwnedByVendor("v1", ["d1"]))).toEqual(["own-div", "own-shared"])
      expect(visible(contractsPrimaryOwnedByVendor("v1", []))).toEqual(["own-shared"])
      expect(visible(contractsOwnedByVendor("v1", ["d1"]))).toEqual([
        "own-div",
        "own-shared",
        "secondary",
      ])
    })

    it("a secondary grouped vendor sees the list row but not the detail", () => {
      expect(visible(contractsOwnedByVendor("v1", undefined))).toContain("secondary")
      expect(visible(primaryContractOwnershipWhereVendor("secondary", "v1", undefined))).toEqual([])
      expect(visible(primaryContractOwnershipWhereVendor("own-div", "v2", undefined))).toEqual([])
    })
  })

  it("purchaseOrderLinesVisibleWhere hides a PO with a line on a contract outside the caller's divisions", () => {
    expect(purchaseOrderLinesVisibleWhere("v1", undefined)).toEqual({})
    expect(purchaseOrderLinesVisibleWhere("v1", ["d1"])).toEqual({
      lineItems: {
        none: { contract: { NOT: contractsOwnedByVendor("v1", ["d1"]) } },
      },
    })
  })

  it("invoiceDivisionVisibleWhere keeps PO-less invoices and scopes PO-linked ones through the PO's contract", () => {
    expect(invoiceDivisionVisibleWhere("v1", undefined)).toEqual({})
    expect(invoiceDivisionVisibleWhere("v1", ["d1"])).toEqual({
      OR: [
        { purchaseOrderId: null },
        {
          purchaseOrder: {
            AND: [
              optionalContractVisibleWhere("v1", ["d1"]),
              purchaseOrderLinesVisibleWhere("v1", ["d1"]),
            ],
          },
        },
      ],
    })
    const ownDivision = { vendorId: "v1", additionalVendorIds: [], vendorDivisionId: "d1" }
    const otherDivision = { vendorId: "v1", additionalVendorIds: [], vendorDivisionId: "d2" }
    const invoices = [
      { id: "no-po", purchaseOrderId: null, purchaseOrder: null },
      {
        id: "po-no-contract",
        purchaseOrderId: "p1",
        purchaseOrder: { contractId: null, contract: null, lineItems: [{ contract: null }] },
      },
      {
        id: "po-own-div",
        purchaseOrderId: "p2",
        purchaseOrder: {
          contractId: "c1",
          contract: ownDivision,
          lineItems: [{ contract: ownDivision }],
        },
      },
      {
        id: "po-other-div",
        purchaseOrderId: "p3",
        purchaseOrder: {
          contractId: "c2",
          contract: otherDivision,
          lineItems: [{ contract: otherDivision }],
        },
      },
      {
        id: "po-lines-span-divisions",
        purchaseOrderId: "p4",
        purchaseOrder: {
          contractId: null,
          contract: null,
          lineItems: [{ contract: ownDivision }, { contract: otherDivision }],
        },
      },
      {
        id: "po-lines-own-div-and-off-contract",
        purchaseOrderId: "p5",
        purchaseOrder: {
          contractId: "c1",
          contract: ownDivision,
          lineItems: [{ contract: ownDivision }, { contract: null }],
        },
      },
    ]
    expect(
      invoices.filter((i) => matchesWhere(i, invoiceDivisionVisibleWhere("v1", ["d1"]))).map((i) => i.id),
    ).toEqual([
      "no-po",
      "po-no-contract",
      "po-own-div",
      "po-lines-own-div-and-off-contract",
    ])
  })

  describe("contractDivisionVisibleSql", () => {
    it("is a no-op for unrestricted callers", () => {
      expect(contractDivisionVisibleSql("ctr", "v1", undefined).sql).toBe("TRUE")
    })

    it("parameterises the vendor and division ids", () => {
      const sql = contractDivisionVisibleSql("ctr", "v1", ["d1", "d2"])
      expect(sql.sql).toBe(
        '("ctr"."vendorDivisionId" IS NULL OR "ctr"."vendorDivisionId" IN (?,?) OR "ctr"."vendorId" <> ?)',
      )
      expect(sql.values).toEqual(["d1", "d2", "v1"])
    })

    it("admits only division-less contracts for a caller with no divisions", () => {
      const sql = contractDivisionVisibleSql("ctr", "v1", [])
      expect(sql.sql).toBe('("ctr"."vendorDivisionId" IS NULL OR "ctr"."vendorId" <> ?)')
      expect(sql.values).toEqual(["v1"])
    })

    it("refuses an alias that is not a plain identifier", () => {
      expect(() => contractDivisionVisibleSql('ctr"; DROP', "v1", [])).toThrow(/Invalid SQL alias/)
      expect(contractDivisionVisibleSql("ctr", "v1", [])).toBeInstanceOf(Prisma.Sql)
    })
  })
})
