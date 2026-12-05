import { describe, it, expect, vi, beforeEach } from "vitest"
import { matchesWhere } from "@/tests/helpers/match-where"

const m = vi.hoisted(() => ({
  poFindMany: vi.fn(),
  poFindFirst: vi.fn(),
  poCount: vi.fn(),
  poAggregate: vi.fn(),
  poGroupBy: vi.fn(),
  poUpdate: vi.fn(),
  lineUpdate: vi.fn(),
  contractFindMany: vi.fn(),
  queryRaw: vi.fn(),
  pricingFindMany: vi.fn(),
  auditFindMany: vi.fn(),
  auditCreate: vi.fn(),
  divisionIds: { value: undefined as string[] | undefined },
}))

vi.mock("@/lib/db", () => {
  const prisma = {
    purchaseOrder: {
      findMany: m.poFindMany,
      findFirst: m.poFindFirst,
      count: m.poCount,
      aggregate: m.poAggregate,
      groupBy: m.poGroupBy,
      update: m.poUpdate,
    },
    pOLineItem: { update: m.lineUpdate },
    contract: { findMany: m.contractFindMany },
    contractPricing: { findMany: m.pricingFindMany },
    auditLog: { findMany: m.auditFindMany, create: m.auditCreate },
    $queryRaw: m.queryRaw,
    $transaction: vi.fn(),
  }
  prisma.$transaction.mockImplementation(
    async (fn: (tx: typeof prisma) => Promise<unknown>) => fn(prisma),
  )
  return { prisma }
})

vi.mock("@/lib/divisions/caller-divisions", () => ({
  requireVendorDivisionScope: vi.fn(async () => ({
    vendor: { id: "ven-arthrex" },
    user: { id: "vuser-1" },
    divisionIds: m.divisionIds.value,
  })),
}))

import {
  getVendorFacilities,
  getVendorPurchaseOrder,
  getVendorPurchaseOrders,
} from "@/lib/actions/vendor-purchase-orders"
import { purchaseOrderPrimaryVisibleWhere } from "@/lib/actions/contracts-vendor-auth"
import {
  purchaseOrderOrigin,
  relinkFacilityPurchaseOrders,
} from "@/lib/purchase-orders/relink"

const FLEX = {
  id: "c-flex",
  vendorId: "ven-stryker",
  additionalVendorIds: ["ven-arthrex"],
  vendorDivisionId: null,
}
const ARTHREX_OWN = {
  id: "c-arx",
  vendorId: "ven-arthrex",
  additionalVendorIds: [],
  vendorDivisionId: "d-1",
}

function multiContractPO() {
  return {
    id: "po-multi",
    vendorId: "ven-arthrex",
    contractId: null,
    contract: null,
    lineItems: [
      { id: "li-flex", contractId: "c-flex", contract: FLEX },
      { id: "li-arx", contractId: "c-arx", contract: ARTHREX_OWN },
      { id: "li-off", contractId: null, contract: null },
    ],
  }
}

function ownLinesPO() {
  return {
    id: "po-own",
    vendorId: "ven-arthrex",
    contractId: null,
    contract: null,
    lineItems: [
      { id: "li-arx", contractId: "c-arx", contract: ARTHREX_OWN },
      { id: "li-off", contractId: null, contract: null },
    ],
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  m.divisionIds.value = undefined
})

describe("purchaseOrderPrimaryVisibleWhere", () => {
  it.each([
    ["unrestricted", undefined],
    ["restricted to its division", ["d-1"]],
  ])(
    "hides a multi-contract PO with a line on a contract the vendor is only secondary on (%s caller)",
    (_label, divisionIds) => {
      const where = purchaseOrderPrimaryVisibleWhere("ven-arthrex", divisionIds)
      expect(matchesWhere(multiContractPO(), where)).toBe(false)
      expect(matchesWhere(ownLinesPO(), where)).toBe(true)
    },
  )

  it("hides a PO whose line sits on another of the vendor's divisions", () => {
    const where = purchaseOrderPrimaryVisibleWhere("ven-arthrex", ["d-2"])
    expect(matchesWhere(ownLinesPO(), where)).toBe(false)
  })

  it("hides another vendor's PO", () => {
    const where = purchaseOrderPrimaryVisibleWhere("ven-stryker", undefined)
    expect(matchesWhere(ownLinesPO(), where)).toBe(false)
  })
})

describe("getVendorPurchaseOrder on a multi-contract PO", () => {
  it.each([undefined, ["d-1"]])(
    "returns no line detail when one line is on a grouped contract (divisions %j)",
    async (divisionIds) => {
      m.divisionIds.value = divisionIds
      m.poFindFirst.mockImplementation(async (args: { where: Record<string, unknown> }) =>
        matchesWhere(multiContractPO(), args.where) ? multiContractPO() : null,
      )
      await expect(getVendorPurchaseOrder("po-multi")).resolves.toBeNull()
      expect(m.poFindFirst.mock.calls[0][0].where).toEqual({
        AND: [
          { id: "po-multi", vendorId: "ven-arthrex" },
          purchaseOrderPrimaryVisibleWhere("ven-arthrex", divisionIds),
        ],
      })
    },
  )
})

describe("getVendorPurchaseOrders list rows", () => {
  it("drops the amount of a row whose lines are not all primary-owned and sums only primary-visible, non-cancelled POs", async () => {
    const rows = [
      { ...multiContractPO(), poNumber: "PO-1", status: "sent", totalCost: 900 },
      { ...ownLinesPO(), poNumber: "PO-2", status: "sent", totalCost: 120 },
    ]
    m.poFindMany.mockImplementation(
      async (args: { where: Record<string, unknown>; select: Record<string, unknown> }) => {
        if (args.select.poType) {
          return rows
            .filter((r) => matchesWhere(r, args.where))
            .map((r) => ({ id: r.id, poType: "standard" }))
        }
        return rows.map((r) => ({
          id: r.id,
          poNumber: r.poNumber,
          facilityId: "fac-1",
          orderDate: new Date("2026-06-10"),
          totalCost: r.totalCost,
          status: r.status,
          isOffContract: false,
          updatedAt: new Date("2026-06-10"),
          facility: { name: "Lighthouse Surgical Center" },
          _count: { lineItems: r.lineItems.length },
        }))
      },
    )
    m.poCount.mockResolvedValue(2)
    m.poAggregate.mockResolvedValue({ _sum: { totalCost: 120 } })
    m.poGroupBy.mockResolvedValue([])

    const result = await getVendorPurchaseOrders()
    expect(result.orders.map((o) => [o.poNumber, o.totalCost, o.financialsRestricted])).toEqual([
      ["PO-1", null, true],
      ["PO-2", 120, false],
    ])

    const aggregateWhere = m.poAggregate.mock.calls[0][0].where
    expect(aggregateWhere).toEqual({
      AND: [
        purchaseOrderPrimaryVisibleWhere("ven-arthrex", undefined),
        { status: { not: "cancelled" } },
      ],
    })
    expect(matchesWhere({ ...ownLinesPO(), status: "cancelled" }, aggregateWhere)).toBe(false)
    expect(matchesWhere({ ...ownLinesPO(), status: "sent" }, aggregateWhere)).toBe(true)
    expect(matchesWhere({ ...multiContractPO(), status: "sent" }, aggregateWhere)).toBe(false)
  })
})

describe("relinkFacilityPurchaseOrders scope", () => {
  it("classifies a PO by its created audit row; no row means vendor-created", () => {
    expect(purchaseOrderOrigin([])).toBe("vendor")
    expect(purchaseOrderOrigin([{ source: "vendor" }])).toBe("vendor")
    expect(purchaseOrderOrigin([{ poNumber: "PO-1" }])).toBe("facility")
  })

  function storedPO(id: string) {
    return {
      id,
      poNumber: id.toUpperCase(),
      status: "sent",
      vendorId: "ven-arthrex",
      orderDate: new Date("2026-06-10"),
      contractId: null,
      isOffContract: true,
      lineItems: [
        {
          id: `${id}-li`,
          sku: null,
          vendorItemNo: "FLEX-ITEM",
          inventoryDescription: "Flex item (Exception)",
          unitPrice: 10,
          isOffContract: true,
          contractId: null,
        },
      ],
    }
  }

  it("resolves a vendor-created PO against the vendor's primary contracts only, so a Flex item stays off-contract", async () => {
    m.poFindMany.mockResolvedValue([storedPO("po-v")])
    m.auditFindMany.mockResolvedValue([
      { entityId: "po-v", metadata: { source: "vendor" } },
    ])
    m.contractFindMany.mockImplementation(async (args: { where: Record<string, unknown> }) =>
      [FLEX].filter((c) => matchesWhere(c, (args.where.AND as Record<string, unknown>[])[0])),
    )

    const [result] = await relinkFacilityPurchaseOrders("fac-1", { apply: false })
    expect(result.origin).toBe("vendor")
    expect(result.contractIdAfter).toBeNull()
    const contractWhere = m.contractFindMany.mock.calls[0][0].where
    expect(contractWhere.AND[0]).toEqual({ vendorId: "ven-arthrex" })
    expect(m.poFindMany.mock.calls[0][0].where).toEqual({
      facilityId: "fac-1",
      status: { not: "cancelled" },
    })
  })

  it("resolves a facility-created PO against grouped contracts too, and audits each changed PO on apply", async () => {
    m.poFindMany.mockResolvedValue([storedPO("po-f")])
    m.auditFindMany.mockResolvedValue([{ entityId: "po-f", metadata: { poNumber: "PO-F" } }])
    m.contractFindMany.mockResolvedValue([
      {
        id: "c-flex",
        name: "Flex",
        effectiveDate: new Date("2021-01-05"),
        expirationDate: new Date("2028-01-05"),
      },
    ])
    m.queryRaw.mockResolvedValue([{ id: "p-1" }])
    m.pricingFindMany.mockResolvedValue([
      {
        id: "p-1",
        contractId: "c-flex",
        vendorItemNo: "FLEX-ITEM",
        description: "Flex item",
        category: null,
        unitPrice: 10,
        listPrice: null,
        uom: "EA",
        effectiveDate: null,
        expirationDate: null,
      },
    ])

    const [result] = await relinkFacilityPurchaseOrders("fac-1", {
      apply: true,
      actorUserId: "admin-1",
    })
    expect(result.origin).toBe("facility")
    expect(result.contractIdAfter).toBe("c-flex")
    const contractWhere = m.contractFindMany.mock.calls[0][0].where
    expect(contractWhere.AND[1]).toEqual({
      OR: [
        { vendorId: { in: ["ven-arthrex"] } },
        { additionalVendorIds: { hasSome: ["ven-arthrex"] } },
      ],
    })
    expect(m.lineUpdate.mock.calls[0][0].data).toMatchObject({
      contractId: "c-flex",
      isOffContract: false,
      inventoryDescription: "Flex item",
    })
    expect(m.auditCreate).toHaveBeenCalledTimes(1)
    expect(m.auditCreate.mock.calls[0][0].data).toMatchObject({
      userId: "admin-1",
      action: "purchaseOrder.relinked",
      entityType: "purchaseOrder",
      entityId: "po-f",
      metadata: {
        origin: "facility",
        contractIdBefore: null,
        contractIdAfter: "c-flex",
      },
    })
  })
})

describe("getVendorFacilities default contract", () => {
  it("defaults a facility's contract only from a contract the vendor is primary on", async () => {
    m.contractFindMany.mockResolvedValueOnce([
      {
        ...FLEX,
        name: "Stryker grouped",
        facilityId: "f-shared",
        facility: { id: "f-shared", name: "Shared" },
        contractFacilities: [{ facilityId: "f-only-grouped", facility: { id: "f-only-grouped", name: "Grouped only" } }],
      },
      {
        ...ARTHREX_OWN,
        name: "Arthrex own",
        facilityId: "f-shared",
        facility: { id: "f-shared", name: "Shared" },
        contractFacilities: [],
      },
    ])
    const rows = await getVendorFacilities()
    expect(rows).toEqual([
      { id: "f-only-grouped", name: "Grouped only", contractId: null, contractName: null },
      { id: "f-shared", name: "Shared", contractId: "c-arx", contractName: "Arthrex own" },
    ])
  })
})
