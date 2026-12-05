import { describe, it, expect, vi, beforeEach } from "vitest"

const m = vi.hoisted(() => ({
  contractCount: vi.fn(),
  contractFindMany: vi.fn(),
  contractFindFirst: vi.fn(),
  pricingFindMany: vi.fn(),
  queryRaw: vi.fn(),
  cogCount: vi.fn(),
  poCount: vi.fn(),
  poCreate: vi.fn(),
  poFindUniqueOrThrow: vi.fn(),
  poFindFirst: vi.fn(),
  poUpdateMany: vi.fn(),
  poGroupBy: vi.fn(),
  lineGroupBy: vi.fn(),
  lineDeleteMany: vi.fn(),
  lineCreateMany: vi.fn(),
  vendorFindMany: vi.fn(),
  logAudit: vi.fn(),
  requireFacility: vi.fn(),
  requireVendor: vi.fn(),
  divisionIds: { value: undefined as string[] | undefined },
}))

vi.mock("@/lib/db", () => {
  const prisma = {
    contract: {
      count: m.contractCount,
      findMany: m.contractFindMany,
      findFirst: m.contractFindFirst,
    },
    contractPricing: { findMany: m.pricingFindMany },
    cOGRecord: { count: m.cogCount },
    vendor: { findMany: m.vendorFindMany },
    purchaseOrder: {
      count: m.poCount,
      create: m.poCreate,
      findUniqueOrThrow: m.poFindUniqueOrThrow,
      findFirst: m.poFindFirst,
      updateMany: m.poUpdateMany,
      groupBy: m.poGroupBy,
    },
    pOLineItem: {
      groupBy: m.lineGroupBy,
      deleteMany: m.lineDeleteMany,
      createMany: m.lineCreateMany,
    },
    $queryRaw: m.queryRaw,
    $transaction: vi.fn(),
  }
  prisma.$transaction.mockImplementation(
    async (fn: (tx: typeof prisma) => Promise<unknown>) => fn(prisma),
  )
  return { prisma }
})

vi.mock("@/lib/actions/auth", () => ({
  requireFacility: m.requireFacility,
  requireVendor: m.requireVendor,
}))
vi.mock("@/lib/divisions/caller-divisions", () => ({
  requireVendorDivisionScope: vi.fn(async () => ({
    ...(await m.requireVendor()),
    divisionIds: m.divisionIds.value,
  })),
}))
vi.mock("@/lib/audit", () => ({ logAudit: m.logAudit }))
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }))

import {
  createPurchaseOrder,
  getFacilityVendors,
  getPOStats,
  updateDraftPurchaseOrder,
} from "@/lib/actions/purchase-orders"
import {
  createVendorPurchaseOrder,
  getVendorPurchaseOrder,
} from "@/lib/actions/vendor-purchase-orders"
import {
  contractsOwnedByVendor,
  contractsPrimaryOwnedByVendor,
  purchaseOrderPrimaryVisibleWhere,
} from "@/lib/actions/contracts-vendor-auth"
import { contractsOwnedByFacility } from "@/lib/actions/contracts-auth"

const FLEX = {
  id: "c-flex",
  name: "Flex",
  effectiveDate: new Date("2021-01-05"),
  expirationDate: new Date("2028-01-05"),
}
const MAKO = {
  id: "c-mako",
  name: "MAKO",
  effectiveDate: new Date("2025-01-27"),
  expirationDate: new Date("2027-12-31"),
}

const PRICING = [
  { id: "p-flex-manifold", contractId: "c-flex", vendorItemNo: "0702-020-000", description: "4 PORT MANIFOLD", category: null, unitPrice: 278.32, listPrice: null, uom: "EA" },
  { id: "p-mako-insert", contractId: "c-mako", vendorItemNo: "723-00-36E", description: "TRIDENT INSERT", category: null, unitPrice: 2449.5, listPrice: null, uom: "EA" },
]

function pricedContracts(contracts: typeof FLEX[]) {
  m.contractFindMany.mockResolvedValue(contracts)
  m.queryRaw.mockResolvedValue(PRICING.map((p) => ({ id: p.id })))
  m.pricingFindMany.mockImplementation(async () =>
    PRICING.filter((p) => contracts.some((c) => c.id === p.contractId)),
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  m.divisionIds.value = undefined
  m.requireFacility.mockResolvedValue({ facility: { id: "fac-1" }, user: { id: "user-1" } })
  m.requireVendor.mockResolvedValue({ vendor: { id: "ven-1" }, user: { id: "vuser-1" } })
  m.contractCount.mockResolvedValue(1)
  m.cogCount.mockResolvedValue(0)
  m.poCount.mockResolvedValue(0)
  m.contractFindMany.mockResolvedValue([])
  m.queryRaw.mockResolvedValue([])
  m.pricingFindMany.mockResolvedValue([])
  m.poCreate.mockImplementation(async (args: { data: Record<string, unknown> }) => ({
    id: "po-1",
    orderDate: new Date("2026-06-10"),
    facility: { name: "Lighthouse Surgical Center" },
    ...args.data,
    lineItems: [],
  }))
})

const base = { facilityId: "fac-1", vendorId: "ven-1", orderDate: "2026-06-10" }

describe("createPurchaseOrder — contract linking", () => {
  it("links a contract item to its contract and sets the PO contract", async () => {
    pricedContracts([FLEX, MAKO])
    await createPurchaseOrder({
      ...base,
      lineItems: [
        { inventoryDescription: "4 PORT MANIFOLD", vendorItemNo: "0702-020-000", quantity: 2, unitPrice: 278.32 },
      ],
    })
    const data = m.poCreate.mock.calls[0][0].data
    expect(data.contractId).toBe("c-flex")
    expect(data.isOffContract).toBe(false)
    expect(data.lineItems.create[0]).toMatchObject({
      vendorItemNo: "0702-020-000",
      contractId: "c-flex",
      isOffContract: false,
    })
  })

  it("scopes contract resolution to the facility, the vendor and the order date", async () => {
    await createPurchaseOrder({
      ...base,
      lineItems: [{ inventoryDescription: "x", vendorItemNo: "X-1", quantity: 1, unitPrice: 1 }],
    })
    const where = m.contractFindMany.mock.calls[0][0].where
    expect(where.AND[0]).toEqual(contractsOwnedByFacility("fac-1"))
    expect(where.AND[1]).toEqual({
      OR: [{ vendorId: { in: ["ven-1"] } }, { additionalVendorIds: { hasSome: ["ven-1"] } }],
    })
    expect(where.AND[2]).toMatchObject({
      effectiveDate: { lte: new Date("2026-06-10") },
      expirationDate: { gte: new Date("2026-06-10") },
    })
  })

  it("links an item priced on two contracts to the first match unless the line names one", async () => {
    const both = [
      { id: "p-flex-insert", contractId: "c-flex", vendorItemNo: "5536-B-500", description: "insert", category: null, unitPrice: 3999, listPrice: null, uom: "EA" },
      { id: "p-mako-insert", contractId: "c-mako", vendorItemNo: "5536-B-500", description: "insert", category: null, unitPrice: 4249.5, listPrice: null, uom: "EA" },
    ]
    m.contractFindMany.mockResolvedValue([FLEX, MAKO])
    m.queryRaw.mockResolvedValue(both.map((p) => ({ id: p.id })))
    m.pricingFindMany.mockResolvedValue(both)

    await createPurchaseOrder({
      ...base,
      lineItems: [{ inventoryDescription: "insert", vendorItemNo: "5536-B-500", quantity: 1, unitPrice: 4249.5 }],
    })
    expect(m.poCreate.mock.calls[0][0].data.lineItems.create[0]).toMatchObject({
      contractId: "c-flex",
      isOffContract: false,
    })

    await createPurchaseOrder({
      ...base,
      lineItems: [
        { inventoryDescription: "insert", vendorItemNo: "5536-B-500", quantity: 1, unitPrice: 4249.5, contractId: "c-mako" },
      ],
    })
    expect(m.poCreate.mock.calls[1][0].data.lineItems.create[0]).toMatchObject({
      contractId: "c-mako",
      isOffContract: false,
    })
  })

  it("decides per line when the lines span two contracts and leaves the PO contract empty", async () => {
    pricedContracts([FLEX, MAKO])
    await createPurchaseOrder({
      ...base,
      lineItems: [
        { inventoryDescription: "manifold", vendorItemNo: "0702-020-000", quantity: 1, unitPrice: 278.32 },
        { inventoryDescription: "insert", vendorItemNo: "723-00-36e", quantity: 1, unitPrice: 2449.5 },
        { inventoryDescription: "custom tray", vendorItemNo: "QA-CUSTOM-001", quantity: 1, unitPrice: 150, isOffContract: true },
      ],
    })
    const data = m.poCreate.mock.calls[0][0].data
    expect(data.contractId).toBeNull()
    expect(data.isOffContract).toBe(false)
    expect(
      data.lineItems.create.map((l: { contractId: string | null; isOffContract: boolean }) => [
        l.contractId,
        l.isOffContract,
      ]),
    ).toEqual([
      ["c-flex", false],
      ["c-mako", false],
      [null, true],
    ])
    expect(m.logAudit.mock.calls[0][0].metadata.contractIds).toEqual(["c-flex", "c-mako"])
  })

  it("puts an exception whose item number is on contract on that contract", async () => {
    pricedContracts([FLEX])
    await createPurchaseOrder({
      ...base,
      lineItems: [
        { inventoryDescription: "manifold", sku: "0702-020-000", quantity: 1, unitPrice: 300, isOffContract: true },
      ],
    })
    const line = m.poCreate.mock.calls[0][0].data.lineItems.create[0]
    expect(line).toMatchObject({
      contractId: "c-flex",
      isOffContract: false,
      vendorItemNo: "0702-020-000",
      sku: "0702-020-000",
    })
  })

  it("never links a contract the client names when it does not price the item", async () => {
    pricedContracts([FLEX])
    await createPurchaseOrder({
      ...base,
      lineItems: [
        { inventoryDescription: "tray", vendorItemNo: "QA-1", quantity: 1, unitPrice: 5, contractId: "c-someone-else" },
      ],
    })
    const data = m.poCreate.mock.calls[0][0].data
    expect(data.contractId).toBeNull()
    expect(data.isOffContract).toBe(true)
    expect(data.lineItems.create[0]).toMatchObject({ contractId: null, isOffContract: true })
  })
})

describe("getPOStats", () => {
  it("leaves cancelled orders out of the totals and counts every other order's lines as spend", async () => {
    m.poGroupBy.mockResolvedValue([
      { status: "sent", isOffContract: false, _count: { _all: 3 } },
      { status: "completed", isOffContract: true, _count: { _all: 1 } },
      { status: "draft", isOffContract: true, _count: { _all: 2 } },
      { status: "pending", isOffContract: false, _count: { _all: 1 } },
      { status: "cancelled", isOffContract: true, _count: { _all: 4 } },
    ])
    m.lineGroupBy.mockResolvedValue([
      { isOffContract: false, _sum: { extendedPrice: 1000, quantity: 7 } },
      { isOffContract: true, _sum: { extendedPrice: 250, quantity: 3 } },
    ])
    const stats = await getPOStats()

    expect(m.lineGroupBy.mock.calls[0][0].where).toEqual({
      purchaseOrder: {
        facilityId: "fac-1",
        status: { in: ["draft", "pending", "approved", "sent", "completed"] },
      },
    })
    expect(stats).toMatchObject({
      totalPOs: 7,
      allCount: 11,
      pendingApproval: 1,
      onContractSpend: 1000,
      offContractSpend: 250,
      totalValue: 1250,
      totalItems: 10,
      onContractCount: 4,
      offContractCount: 3,
      tabCounts: { all: 7, onContract: 4, offContract: 3, pending: 1 },
    })
    expect(stats).not.toHaveProperty("listOnContractCount")
    expect(stats).not.toHaveProperty("listOffContractCount")
    expect(stats.statusCounts.cancelled).toBe(4)
  })
})

describe("getFacilityVendors", () => {
  it("hides retired DO NOT USE vendors from the pickers", async () => {
    m.vendorFindMany.mockResolvedValue([
      { id: "v1", name: "Arthrex" },
      { id: "v2", name: "DO NOT USE - DEPUY SYNTHES - USE J&J 226" },
      { id: "v3", name: "Stryker" },
    ])
    expect((await getFacilityVendors()).map((v) => v.name)).toEqual(["Arthrex", "Stryker"])
  })
})

describe("updateDraftPurchaseOrder", () => {
  const input = {
    orderDate: "2026-06-11",
    lineItems: [
      { inventoryDescription: "manifold", vendorItemNo: "0702-020-000", quantity: 3, unitPrice: 278.32 },
    ],
  }

  it("refuses a purchase order that is no longer a draft", async () => {
    m.poFindUniqueOrThrow.mockResolvedValue({ status: "sent", vendorId: "ven-1", poNumber: "PO-1" })
    await expect(updateDraftPurchaseOrder("po-1", input)).rejects.toThrow(/Only a draft/)
    expect(m.poUpdateMany).not.toHaveBeenCalled()
    expect(m.lineDeleteMany).not.toHaveBeenCalled()
  })

  it("refuses when the draft was submitted between the read and the write", async () => {
    m.poFindUniqueOrThrow.mockResolvedValue({ status: "draft", vendorId: "ven-1", poNumber: "PO-1" })
    m.poUpdateMany.mockResolvedValue({ count: 0 })
    await expect(updateDraftPurchaseOrder("po-1", input)).rejects.toThrow(/Only a draft/)
    expect(m.lineDeleteMany).not.toHaveBeenCalled()
  })

  it("replaces the lines of the caller's own draft and re-links them", async () => {
    pricedContracts([FLEX])
    m.poFindUniqueOrThrow.mockResolvedValue({ status: "draft", vendorId: "ven-1", poNumber: "PO-1", lineItems: [] })
    m.poUpdateMany.mockResolvedValue({ count: 1 })
    await updateDraftPurchaseOrder("po-1", input)

    expect(m.poFindUniqueOrThrow.mock.calls[0][0].where).toEqual({ id: "po-1", facilityId: "fac-1" })
    const claim = m.poUpdateMany.mock.calls[0][0]
    expect(claim.where).toEqual({ id: "po-1", facilityId: "fac-1", status: "draft" })
    expect(claim.data).toMatchObject({
      contractId: "c-flex",
      isOffContract: false,
      status: "draft",
      orderDate: new Date("2026-06-11"),
    })
    expect(claim.data.totalCost).toBeCloseTo(834.96)
    expect(m.lineDeleteMany.mock.calls[0][0].where).toEqual({
      purchaseOrderId: "po-1",
      purchaseOrder: { facilityId: "fac-1" },
    })
    expect(m.lineCreateMany.mock.calls[0][0].data).toEqual([
      expect.objectContaining({
        purchaseOrderId: "po-1",
        vendorItemNo: "0702-020-000",
        quantity: 3,
        contractId: "c-flex",
        isOffContract: false,
      }),
    ])
    expect(m.logAudit.mock.calls[0][0]).toMatchObject({
      action: "purchaseOrder.updated",
      entityId: "po-1",
    })
  })

  it("submits the draft when asked to", async () => {
    m.poFindUniqueOrThrow.mockResolvedValue({ status: "draft", vendorId: "ven-1", poNumber: "PO-1", lineItems: [] })
    m.poUpdateMany.mockResolvedValue({ count: 1 })
    await updateDraftPurchaseOrder("po-1", { ...input, submit: true })
    expect(m.poUpdateMany.mock.calls[0][0].data.status).toBe("sent")
    expect(m.logAudit.mock.calls[0][0].action).toBe("purchaseOrder.sent")
  })
})

describe("getVendorPurchaseOrder", () => {
  const stored = {
    id: "po-9",
    poNumber: "PO-00009",
    orderDate: new Date("2026-06-10"),
    totalCost: 278.32,
    status: "pending",
    poType: "emergency",
    isOffContract: false,
    facility: { name: "Lighthouse Surgical Center" },
    contract: { name: "Flex" },
    lineItems: [
      {
        id: "li-1",
        sku: "0702-020-000",
        vendorItemNo: null,
        inventoryDescription: "4 PORT MANIFOLD",
        quantity: 1,
        unitPrice: 278.32,
        extendedPrice: 278.32,
        uom: "EA",
        isOffContract: false,
        lotNumber: null,
        serialNumber: null,
        contract: { name: "Flex" },
      },
    ],
  }

  it("scopes the read to the caller's vendor and divisions and returns the lines", async () => {
    m.divisionIds.value = ["d-1"]
    m.poFindFirst.mockResolvedValue(stored)
    const detail = await getVendorPurchaseOrder("po-9")

    const args = m.poFindFirst.mock.calls[0][0]
    expect(args.where).toEqual({
      AND: [
        { id: "po-9", vendorId: "ven-1" },
        purchaseOrderPrimaryVisibleWhere("ven-1", ["d-1"]),
      ],
    })
    expect(detail).toMatchObject({
      poNumber: "PO-00009",
      poType: "Emergency",
      contractName: "Flex",
      lineItems: [
        {
          itemNumber: "0702-020-000",
          description: "4 PORT MANIFOLD",
          quantity: 1,
          unitPrice: 278.32,
          contractName: "Flex",
          isOffContract: false,
        },
      ],
    })
  })

  it("never selects patient or internal fields", async () => {
    m.poFindFirst.mockResolvedValue(stored)
    await getVendorPurchaseOrder("po-9")
    const args = m.poFindFirst.mock.calls[0][0]
    expect(args.include).toBeUndefined()
    for (const field of [
      "patientMrn",
      "patientInitials",
      "procedureDate",
      "notes",
      "glCode",
      "departmentCode",
      "billToAddress",
    ]) {
      expect(args.select).not.toHaveProperty(field)
    }
  })

  it("returns no detail for a purchase order outside the caller's primary scope", async () => {
    m.poFindFirst.mockResolvedValue(null)
    await expect(getVendorPurchaseOrder("po-other")).resolves.toBeNull()
  })
})

describe("createVendorPurchaseOrder", () => {
  const vendorInput = {
    facilityId: "fac-1",
    poType: "emergency" as const,
    orderDate: "2026-06-10",
    lineItems: [
      { inventoryDescription: "manifold", sku: "0702-020-000", quantity: 1, unitPrice: 278.32, lotNumber: "LOT-7" },
      { inventoryDescription: "custom", sku: "QA-9", quantity: 1, unitPrice: 10, isOffContract: true },
    ],
  }

  it("saves the PO type, the item number and a per-line contract", async () => {
    pricedContracts([FLEX])
    await createVendorPurchaseOrder(vendorInput)
    const data = m.poCreate.mock.calls[0][0].data
    expect(data).toMatchObject({
      poType: "emergency",
      contractId: "c-flex",
      isOffContract: false,
      status: "pending",
      vendorId: "ven-1",
    })
    expect(data.lineItems.create).toEqual([
      expect.objectContaining({
        sku: "0702-020-000",
        vendorItemNo: "0702-020-000",
        contractId: "c-flex",
        isOffContract: false,
        lotNumber: "LOT-7",
      }),
      expect.objectContaining({
        sku: "QA-9",
        vendorItemNo: "QA-9",
        contractId: null,
        isOffContract: true,
      }),
    ])
  })

  it("resolves contracts through the caller's primary, division-visible contracts at that facility", async () => {
    m.divisionIds.value = ["d-1"]
    await createVendorPurchaseOrder(vendorInput)
    const where = m.contractFindMany.mock.calls[0][0].where
    expect(where.AND[0]).toEqual(contractsPrimaryOwnedByVendor("ven-1", ["d-1"]))
    expect(where.AND[1]).toEqual(contractsOwnedByFacility("fac-1"))
    expect(m.contractCount.mock.calls[0][0].where.AND[0]).toEqual(
      contractsOwnedByVendor("ven-1", ["d-1"]),
    )
  })

  it("writes an audit row", async () => {
    await createVendorPurchaseOrder(vendorInput)
    expect(m.logAudit).toHaveBeenCalledOnce()
    expect(m.logAudit.mock.calls[0][0]).toMatchObject({
      userId: "vuser-1",
      action: "purchaseOrder.created",
      entityType: "purchaseOrder",
      entityId: "po-1",
      metadata: {
        source: "vendor",
        vendorId: "ven-1",
        facilityId: "fac-1",
        poType: "emergency",
        lineItemCount: 2,
      },
    })
  })

  it("refuses a facility the vendor has no relationship with", async () => {
    m.contractCount.mockResolvedValue(0)
    m.poCount.mockResolvedValue(0)
    await expect(createVendorPurchaseOrder(vendorInput)).resolves.toMatchObject({
      ok: false,
      error: expect.stringMatching(/No relationship/),
    })
    expect(m.poCreate).not.toHaveBeenCalled()
    expect(m.logAudit).not.toHaveBeenCalled()
  })

  it("rejects an unknown PO type", async () => {
    await expect(
      createVendorPurchaseOrder({ ...vendorInput, poType: "rush" as never }),
    ).resolves.toMatchObject({ ok: false })
    expect(m.poCreate).not.toHaveBeenCalled()
  })
})
