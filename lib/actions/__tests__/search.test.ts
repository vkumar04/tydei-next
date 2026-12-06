import { describe, it, expect, vi, beforeEach } from "vitest"

const {
  memberFindFirstMock,
  contractFindManyMock,
  pendingFindManyMock,
  vendorFindManyMock,
  alertFindManyMock,
  poFindManyMock,
  invoiceFindManyMock,
  reportFindManyMock,
  categoryFindManyMock,
  cogFindManyMock,
  requireAuthMock,
  divisionState,
} = vi.hoisted(() => ({
  pendingFindManyMock: vi.fn(),
  divisionState: { ids: undefined as string[] | undefined },
  memberFindFirstMock: vi.fn(),
  contractFindManyMock: vi.fn(),
  vendorFindManyMock: vi.fn(),
  alertFindManyMock: vi.fn(),
  poFindManyMock: vi.fn(),
  invoiceFindManyMock: vi.fn(),
  reportFindManyMock: vi.fn(),
  categoryFindManyMock: vi.fn(),
  cogFindManyMock: vi.fn(),
  requireAuthMock: vi.fn(),
}))

vi.mock("@/lib/db", () => ({
  prisma: {
    member: { findFirst: memberFindFirstMock },
    contract: { findMany: contractFindManyMock },
    pendingContract: { findMany: pendingFindManyMock },
    vendor: { findMany: vendorFindManyMock },
    alert: { findMany: alertFindManyMock },
    purchaseOrder: { findMany: poFindManyMock },
    invoice: { findMany: invoiceFindManyMock },
    reportSchedule: { findMany: reportFindManyMock },
    productCategory: { findMany: categoryFindManyMock },
    cOGRecord: { findMany: cogFindManyMock },
  },
}))

vi.mock("@/lib/actions/auth", () => ({
  requireAuth: requireAuthMock,
}))
vi.mock("@/lib/serialize", () => ({ serialize: <T,>(v: T) => v }))
vi.mock("@/lib/divisions/caller-divisions", () => ({
  callerVendorDivisionIds: vi.fn(async () => divisionState.ids),
}))

import { globalSearch } from "@/lib/actions/search"
import {
  contractsOwnedByVendor,
  contractsPrimaryOwnedByVendor,
  optionalContractVisibleWhere,
  purchaseOrderLinesVisibleWhere,
} from "@/lib/actions/contracts-vendor-auth"
import { vendorAlertScope } from "@/lib/alerts/vendor-alert-scope"
import { facilityVisiblePendingContractWhere } from "@/lib/contracts/pending-facility-visibility"

const NOT_APPROVED = {
  AND: [{ approvedContractId: null }, { status: { not: "approved" } }],
}
const PENDING_ROW = {
  id: "pc-1",
  contractName: "Knee Implants 2027",
  contractNumber: "KN-27",
  status: "submitted",
  vendorName: "Stryker",
  facilityName: "Lighthouse Surgical Center",
}

beforeEach(() => {
  vi.clearAllMocks()
  divisionState.ids = undefined
  requireAuthMock.mockResolvedValue({ user: { id: "u-1" } })
  for (const m of [
    contractFindManyMock,
    pendingFindManyMock,
    vendorFindManyMock,
    alertFindManyMock,
    poFindManyMock,
    invoiceFindManyMock,
    reportFindManyMock,
    categoryFindManyMock,
    cogFindManyMock,
  ]) {
    m.mockResolvedValue([])
  }
})

function asVendor(vendorId: string) {
  memberFindFirstMock.mockResolvedValue({
    organization: { facility: null, vendor: { id: vendorId } },
  })
}
function asFacility(facilityId: string) {
  memberFindFirstMock.mockResolvedValue({
    organization: { facility: { id: facilityId }, vendor: null },
  })
}

describe("globalSearch — contract ownership scope (group-vendor drift)", () => {
  it("vendor search includes grouped contracts via additionalVendorIds", async () => {
    asVendor("v-9")
    await globalSearch("knee")

    const where = contractFindManyMock.mock.calls[0][0].where
    expect(Array.isArray(where.AND)).toBe(true)
    const ownership = where.AND[0]
    expect(ownership.OR).toContainEqual({ vendorId: "v-9" })
    expect(ownership.OR).toContainEqual({ additionalVendorIds: { has: "v-9" } })
    expect(where.AND[1].OR).toEqual([
      { name: { contains: "knee", mode: "insensitive" } },
      { contractNumber: { contains: "knee", mode: "insensitive" } },
      {
        AND: [
          contractsPrimaryOwnedByVendor("v-9", undefined),
          { description: { contains: "knee", mode: "insensitive" } },
        ],
      },
    ])
  })

  it("never scopes a vendor by a bare { vendorId } (no additionalVendorIds branch)", async () => {
    asVendor("v-1")
    await globalSearch("hip")
    const where = contractFindManyMock.mock.calls[0][0].where
    const ownership = where.AND[0]
    expect(ownership.OR).toContainEqual({ additionalVendorIds: { has: "v-1" } })
  })

  it("a division-restricted vendor search is division-scoped for contracts, alerts and POs", async () => {
    asVendor("v-1")
    divisionState.ids = ["d-1"]
    await globalSearch("knee")
    const where = contractFindManyMock.mock.calls[0][0].where
    expect(where.AND[0]).toEqual(contractsOwnedByVendor("v-1", ["d-1"]))
    const childScope = optionalContractVisibleWhere("v-1", ["d-1"])
    const alertAnd = alertFindManyMock.mock.calls[0][0].where.AND
    expect(alertAnd.slice(0, -1)).toEqual(vendorAlertScope("v-1", ["d-1"]))
    expect(poFindManyMock.mock.calls[0][0].where.AND).toEqual([
      childScope,
      purchaseOrderLinesVisibleWhere("v-1", ["d-1"]),
    ])
  })

  it("facility search scopes by facilityId", async () => {
    asFacility("fac-1")
    await globalSearch("stryker")
    const where = contractFindManyMock.mock.calls[0][0].where
    expect(where.AND[0]).toEqual({ facilityId: "fac-1" })
    expect(where.AND[1].OR).toContainEqual({ description: { contains: "stryker", mode: "insensitive" } })
  })

  it("vendor alert search is limited to vendor-portal alerts on primary-owned or contract-less rows", async () => {
    asVendor("v-1")
    await globalSearch("rebate")
    const alertAnd = alertFindManyMock.mock.calls[0][0].where.AND
    expect(alertAnd).toContainEqual({ portalType: "vendor" })
    expect(alertAnd).toContainEqual({ vendorId: "v-1" })
    expect(alertAnd).toContainEqual({
      OR: [{ contractId: null }, { contract: contractsPrimaryOwnedByVendor("v-1", undefined) }],
    })
    expect(JSON.stringify(alertAnd)).not.toContain("additionalVendorIds")
  })
})

describe("globalSearch — COG query fields", () => {
  it("searches real COGRecord fields, never a stale `sku`", async () => {
    asFacility("fac-1")
    await globalSearch("12345")
    const where = cogFindManyMock.mock.calls[0][0].where
    const orFields = where.OR.map((c: Record<string, unknown>) => Object.keys(c)[0])
    expect(orFields).not.toContain("sku")
    expect(orFields).toEqual(
      expect.arrayContaining([
        "vendorItemNo",
        "inventoryDescription",
        "manufacturerNo",
        "inventoryNumber",
      ]),
    )
  })
})

describe("globalSearch — per-source resilience", () => {
  it("one failing source degrades to [] without rejecting the whole search", async () => {
    asFacility("fac-1")
    contractFindManyMock.mockRejectedValue(new Error("Unknown argument `sku`"))
    vendorFindManyMock.mockResolvedValue([
      { id: "v-1", name: "Stryker", displayName: null, division: null },
    ])

    const res = await globalSearch("stryker")
    expect(res.contracts).toEqual([])
    expect(res.vendors).toHaveLength(1)
    expect(res.vendors[0].name).toBe("Stryker")
  })
})

describe("globalSearch — invoice deep-link", () => {
  beforeEach(() => {
    invoiceFindManyMock.mockResolvedValue([
      {
        id: "inv-7",
        invoiceNumber: "INV-7",
        status: "flagged",
        totalInvoiceCost: 100,
        vendor: { name: "Acme" },
      },
    ])
  })

  it("facility invoice links to the invoice detail route", async () => {
    asFacility("fac-1")
    const res = await globalSearch("INV-7")
    expect(res.invoices[0].href).toBe("/dashboard/invoice-validation/inv-7")
  })

  it("vendor invoice links to the vendor invoices surface", async () => {
    asVendor("v-1")
    const res = await globalSearch("INV-7")
    expect(res.invoices[0].href).toBe("/vendor/invoices")
  })
})

describe("globalSearch — tenant scope on every source", () => {
  it("scopes vendor PO, alert and invoice searches to the caller's vendor", async () => {
    asVendor("v-1")
    await globalSearch("PO-1")
    for (const m of [poFindManyMock, invoiceFindManyMock]) {
      expect(m.mock.calls[0][0].where).toMatchObject({ vendorId: "v-1" })
      expect(m.mock.calls[0][0].where).not.toHaveProperty("facilityId")
    }
    const alertWhere = alertFindManyMock.mock.calls[0][0].where
    expect(alertWhere.AND).toContainEqual({ vendorId: "v-1" })
    expect(JSON.stringify(alertWhere)).not.toContain("facilityId")
  })

  it("scopes facility PO, alert and invoice searches to the caller's facility", async () => {
    asFacility("f-1")
    await globalSearch("PO-1")
    for (const m of [poFindManyMock, invoiceFindManyMock]) {
      expect(m.mock.calls[0][0].where).toMatchObject({ facilityId: "f-1" })
    }
    expect(alertFindManyMock.mock.calls[0][0].where.AND).toContainEqual({ facilityId: "f-1" })
    const alertSearch = alertFindManyMock.mock.calls[0][0].where.AND.at(-1)
    expect(alertSearch.status).toEqual({ in: ["new_alert", "read"] })
  })

  it("returns nothing and runs no query for a caller with no facility or vendor", async () => {
    memberFindFirstMock.mockResolvedValue(null)
    const res = await globalSearch("PO-1")
    expect(Object.values(res).every((group) => group.length === 0)).toBe(true)
    for (const m of [contractFindManyMock, pendingFindManyMock, vendorFindManyMock, alertFindManyMock, poFindManyMock, invoiceFindManyMock, categoryFindManyMock]) {
      expect(m).not.toHaveBeenCalled()
    }
  })
})

describe("globalSearch — links stay in the caller's portal", () => {
  it("vendor hits link to /vendor routes, never /dashboard", async () => {
    asVendor("v-1")
    contractFindManyMock.mockResolvedValue([{ id: "c-1", name: "C", contractNumber: null, status: "active", vendor: { name: "V" } }])
    vendorFindManyMock.mockResolvedValue([{ id: "v-1", name: "V", displayName: null, division: null }])
    alertFindManyMock.mockResolvedValue([{ id: "a-1", title: "A", description: null, severity: "high", portalType: "vendor" }])
    poFindManyMock.mockResolvedValue([{ id: "po-1", poNumber: "1", status: "open", totalCost: 1, vendor: { name: "V" } }])
    categoryFindManyMock.mockResolvedValue([{ id: "cat-1", name: "Spine", description: null }])
    const res = await globalSearch("xx")
    const hrefs = [...res.contracts, ...res.vendors, ...res.alerts, ...res.purchaseOrders, ...res.categories].map((r) => r.href)
    expect(hrefs.length).toBe(5)
    for (const href of hrefs) expect(href?.startsWith("/vendor/")).toBe(true)
  })

  it("facility COG links point at the cog-data route", async () => {
    asFacility("f-1")
    categoryFindManyMock.mockResolvedValue([{ id: "cat-1", name: "Spine", description: null }])
    cogFindManyMock.mockResolvedValue([{ id: "r-1", vendorItemNo: "SKU1", inventoryDescription: "Cup", vendorName: "V" }])
    const res = await globalSearch("xx")
    expect(res.categories[0].href).toMatch(/^\/dashboard\/cog-data\?/)
    expect(res.cogItems[0].href).toMatch(/^\/dashboard\/cog-data\?/)
  })

  it("grouped-secondary vendor contract hits are restricted and carry no detail link", async () => {
    asVendor("v-2")
    contractFindManyMock.mockImplementation(async (args: { select: Record<string, unknown> }) =>
      Object.keys(args.select).length === 1
        ? [{ id: "c-own" }]
        : [
            { id: "c-own", name: "Own", contractNumber: null, status: "active", vendor: { name: "V2" } },
            { id: "c-grp", name: "Grouped", contractNumber: null, status: "active", vendor: { name: "Primary" } },
          ],
    )
    const res = await globalSearch("xx")
    const ownershipWhere = contractFindManyMock.mock.calls[1][0].where
    expect(ownershipWhere.AND).toContainEqual({ id: { in: ["c-own", "c-grp"] } })
    expect(ownershipWhere.AND).toContainEqual(contractsPrimaryOwnedByVendor("v-2", undefined))
    expect(res.contracts.find((c) => c.id === "c-own")).toMatchObject({
      href: "/vendor/contracts/c-own",
      financialsRestricted: false,
    })
    expect(res.contracts.find((c) => c.id === "c-grp")).toMatchObject({
      href: null,
      financialsRestricted: true,
    })
  })

  it("facility contract hits are never restricted and run no primary-ownership lookup", async () => {
    asFacility("f-1")
    contractFindManyMock.mockResolvedValue([
      { id: "c-1", name: "C", contractNumber: null, status: "active", vendor: { name: "V" } },
    ])
    const res = await globalSearch("xx")
    expect(contractFindManyMock).toHaveBeenCalledTimes(1)
    expect(res.contracts[0]).toMatchObject({
      href: "/dashboard/contracts/c-1",
      financialsRestricted: false,
    })
  })
})

describe("globalSearch — pending submissions", () => {
  it("facility search reads only the caller facility's non-draft, unapproved submissions", async () => {
    asFacility("f-1")
    await globalSearch("knee")
    expect(pendingFindManyMock).toHaveBeenCalledTimes(1)
    const args = pendingFindManyMock.mock.calls[0][0]
    expect(args.where.AND[0]).toEqual(facilityVisiblePendingContractWhere("f-1"))
    expect(args.where.AND[0]).toEqual({
      AND: [{ facilityId: "f-1" }, { status: { notIn: ["draft"] } }],
    })
    expect(args.where.AND[1]).toEqual(NOT_APPROVED)
    expect(args.where.AND[2]).toEqual({
      OR: [
        { contractName: { contains: "knee", mode: "insensitive" } },
        { contractNumber: { contains: "knee", mode: "insensitive" } },
        { vendorName: { contains: "knee", mode: "insensitive" } },
      ],
    })
    expect(Object.keys(args.where)).toEqual(["AND"])
    expect(args.take).toBe(5)
  })

  it("selects identifying fields only, never money or free text", async () => {
    for (const run of [() => asFacility("f-1"), () => asVendor("v-1")]) {
      vi.clearAllMocks()
      pendingFindManyMock.mockResolvedValue([])
      run()
      await globalSearch("knee")
      const select = pendingFindManyMock.mock.calls[0][0].select
      expect(Object.keys(select).sort()).toEqual(
        ["contractName", "contractNumber", "facilityName", "id", "status", "vendorName"],
      )
      for (const banned of [
        "totalValue",
        "annualValue",
        "notes",
        "capitalCost",
        "terms",
        "pricingData",
        "reviewNotes",
        "documents",
      ]) {
        expect(select).not.toHaveProperty(banned)
      }
    }
  })

  it("an unrestricted (super) vendor search is still keyed to the caller's own vendor", async () => {
    asVendor("v-1")
    divisionState.ids = undefined
    await globalSearch("knee")
    const where = pendingFindManyMock.mock.calls[0][0].where
    expect(Object.keys(where)).toEqual(["AND"])
    expect(where.AND[0]).toEqual({ vendorId: "v-1" })
    expect(where.AND[1]).toEqual({})
    expect(where.AND[2]).toEqual(NOT_APPROVED)
    expect(where.AND[3].OR).toContainEqual({
      facilityName: { contains: "knee", mode: "insensitive" },
    })
    expect(JSON.stringify(where)).not.toContain("facilityId")
  })

  it("a division-restricted vendor search sees only its divisions plus undivisioned submissions", async () => {
    asVendor("v-1")
    divisionState.ids = ["d-1"]
    await globalSearch("knee")
    const where = pendingFindManyMock.mock.calls[0][0].where
    expect(where.AND[0]).toEqual({ vendorId: "v-1" })
    expect(where.AND[1]).toEqual({
      OR: [{ vendorDivisionId: null }, { vendorDivisionId: { in: ["d-1"] } }],
    })
  })

  it("a vendor user in no division sees only undivisioned submissions", async () => {
    asVendor("v-1")
    divisionState.ids = []
    await globalSearch("knee")
    const where = pendingFindManyMock.mock.calls[0][0].where
    expect(where.AND[1]).toEqual({ vendorDivisionId: null })
  })

  it("links to existing routes and carries no money in the result", async () => {
    pendingFindManyMock.mockResolvedValue([PENDING_ROW])
    asFacility("f-1")
    const facilityRes = await globalSearch("knee")
    expect(facilityRes.submissions).toEqual([
      {
        id: "pc-1",
        name: "Knee Implants 2027",
        description: "Stryker · KN-27 · Submitted",
        href: "/dashboard/contracts",
        type: "submission",
      },
    ])
    asVendor("v-1")
    const vendorRes = await globalSearch("knee")
    expect(vendorRes.submissions).toEqual([
      {
        id: "pc-1",
        name: "Knee Implants 2027",
        description: "Lighthouse Surgical Center · KN-27 · Submitted",
        href: "/vendor/contracts/pending/pc-1/edit",
        type: "submission",
      },
    ])
  })

  it("a failing submissions read degrades to [] without failing the search", async () => {
    asFacility("f-1")
    pendingFindManyMock.mockRejectedValue(new Error("boom"))
    const res = await globalSearch("knee")
    expect(res.submissions).toEqual([])
  })
})
