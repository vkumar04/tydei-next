import { describe, it, expect, vi, beforeEach } from "vitest"
import { matchesWhere } from "@/tests/helpers/match-where"

const m = vi.hoisted(() => ({
  poFindFirst: vi.fn(),
  poUpdateMany: vi.fn(),
  lineUpdateMany: vi.fn(),
  auditCreate: vi.fn(),
  requireCanMutate: vi.fn(),
  divisionIds: { value: undefined as string[] | undefined },
}))

vi.mock("@/lib/db", () => {
  const prisma = {
    purchaseOrder: { findFirst: m.poFindFirst, updateMany: m.poUpdateMany },
    pOLineItem: { updateMany: m.lineUpdateMany },
    auditLog: { create: m.auditCreate },
    $transaction: vi.fn(),
  }
  prisma.$transaction.mockImplementation(
    async (fn: (tx: typeof prisma) => Promise<unknown>) => fn(prisma),
  )
  return { prisma }
})

vi.mock("@/lib/divisions/caller-divisions", () => ({
  requireVendorDivisionScope: vi.fn(async () => ({
    vendor: { id: "ven-1" },
    user: { id: "vuser-1" },
    divisionIds: m.divisionIds.value,
  })),
}))
vi.mock("@/lib/actions/auth-permissions", () => ({
  requireCanMutate: m.requireCanMutate,
}))
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }))

import {
  acknowledgeVendorPurchaseOrder,
  updateVendorPOFulfillment,
} from "@/lib/actions/vendor-purchase-orders"
import { purchaseOrderPrimaryVisibleWhere } from "@/lib/actions/contracts-vendor-auth"
import {
  canVendorAcknowledge,
  canVendorFulfil,
  fulfillmentStatusFor,
  poVendorProgress,
} from "@/lib/purchase-orders/status-flow"

const sentPO = {
  id: "po-1",
  poNumber: "PO-00001",
  facilityId: "fac-1",
  status: "sent",
  acknowledgedAt: null as Date | null,
  fulfillmentStatus: null as string | null,
  lineItems: [
    { id: "li-1", quantity: 3, quantityFulfilled: 0 },
    { id: "li-2", quantity: 2, quantityFulfilled: 0 },
  ],
}

beforeEach(() => {
  vi.clearAllMocks()
  m.divisionIds.value = undefined
  m.requireCanMutate.mockResolvedValue(undefined)
  m.poUpdateMany.mockResolvedValue({ count: 1 })
  m.lineUpdateMany.mockResolvedValue({ count: 1 })
})

describe("PO vendor status flow", () => {
  it("moves sent → awaiting → acknowledged → partially fulfilled → fulfilled", () => {
    const base = { status: "sent", acknowledgedAt: null, fulfillmentStatus: null }
    expect(poVendorProgress(base)).toBe("awaiting_acknowledgement")
    expect(canVendorAcknowledge(base)).toBe(true)
    expect(canVendorFulfil(base)).toBe(false)
    const acked = { ...base, acknowledgedAt: new Date() }
    expect(poVendorProgress(acked)).toBe("acknowledged")
    expect(canVendorAcknowledge(acked)).toBe(false)
    expect(canVendorFulfil(acked)).toBe(true)
    expect(poVendorProgress({ ...acked, fulfillmentStatus: "partial" })).toBe("partially_fulfilled")
    expect(poVendorProgress({ ...acked, fulfillmentStatus: "fulfilled" })).toBe("fulfilled")
  })

  it("lets the vendor act on sent POs only", () => {
    for (const status of ["draft", "pending", "approved", "completed", "cancelled"]) {
      const po = { status, acknowledgedAt: new Date(), fulfillmentStatus: null }
      expect(canVendorAcknowledge({ ...po, acknowledgedAt: null })).toBe(false)
      expect(canVendorFulfil(po)).toBe(false)
    }
    expect(poVendorProgress({ status: "approved", acknowledgedAt: null, fulfillmentStatus: null })).toBeNull()
  })

  it("derives the fulfilment status from shipped quantities", () => {
    expect(fulfillmentStatusFor([{ quantity: 2, quantityFulfilled: 0 }])).toBeNull()
    expect(fulfillmentStatusFor([{ quantity: 2, quantityFulfilled: 1 }])).toBe("partial")
    expect(
      fulfillmentStatusFor([
        { quantity: 2, quantityFulfilled: 2 },
        { quantity: 1, quantityFulfilled: 0 },
      ]),
    ).toBe("partial")
    expect(fulfillmentStatusFor([{ quantity: 2, quantityFulfilled: 2 }])).toBe("fulfilled")
  })
})

describe("acknowledgeVendorPurchaseOrder", () => {
  it("is gated on requireCanMutate", async () => {
    m.requireCanMutate.mockRejectedValue(new Error("read-only"))
    await expect(acknowledgeVendorPurchaseOrder("po-1")).rejects.toThrow("read-only")
    expect(m.poFindFirst).not.toHaveBeenCalled()
  })

  it("reads through the primary-only scope and claims a sent, unacknowledged PO, with an audit row", async () => {
    m.divisionIds.value = ["d-1"]
    m.poFindFirst.mockResolvedValue(sentPO)
    await acknowledgeVendorPurchaseOrder("po-1")
    expect(m.poFindFirst.mock.calls[0][0].where).toEqual({
      AND: [{ id: "po-1", vendorId: "ven-1" }, purchaseOrderPrimaryVisibleWhere("ven-1", ["d-1"])],
    })
    expect(m.poUpdateMany.mock.calls[0][0]).toMatchObject({
      where: { id: "po-1", vendorId: "ven-1", status: "sent", acknowledgedAt: null },
      data: { acknowledgedById: "vuser-1" },
    })
    expect(m.auditCreate.mock.calls[0][0].data).toMatchObject({
      userId: "vuser-1",
      action: "purchaseOrder.acknowledged",
      entityId: "po-1",
    })
  })

  it("refuses a PO that has a line on a contract the vendor is only secondary on", async () => {
    const multi = {
      ...sentPO,
      vendorId: "ven-1",
      contractId: null,
      contract: null,
      lineItems: [{ contract: { id: "c-flex", vendorId: "ven-other", vendorDivisionId: null } }],
    }
    m.poFindFirst.mockImplementation(async (args: { where: Record<string, unknown> }) =>
      matchesWhere(multi, args.where) ? multi : null,
    )
    await expect(acknowledgeVendorPurchaseOrder("po-1")).rejects.toThrow(/not found/)
    expect(m.poUpdateMany).not.toHaveBeenCalled()
  })

  it("refuses a PO that is not sent, or already acknowledged", async () => {
    m.poFindFirst.mockResolvedValue({ ...sentPO, status: "approved" })
    await expect(acknowledgeVendorPurchaseOrder("po-1")).rejects.toThrow(/sent to you/)
    m.poFindFirst.mockResolvedValue({ ...sentPO, acknowledgedAt: new Date() })
    await expect(acknowledgeVendorPurchaseOrder("po-1")).rejects.toThrow(/already acknowledged/)
    expect(m.poUpdateMany).not.toHaveBeenCalled()
  })

  it("fails when the facility changed the PO in between", async () => {
    m.poFindFirst.mockResolvedValue(sentPO)
    m.poUpdateMany.mockResolvedValue({ count: 0 })
    await expect(acknowledgeVendorPurchaseOrder("po-1")).rejects.toThrow(/changed/)
    expect(m.auditCreate).not.toHaveBeenCalled()
  })
})

describe("updateVendorPOFulfillment", () => {
  const acked = { ...sentPO, acknowledgedAt: new Date("2026-06-11") }

  it("requires acknowledgement first", async () => {
    m.poFindFirst.mockResolvedValue(sentPO)
    await expect(
      updateVendorPOFulfillment({ id: "po-1", markAllFulfilled: true }),
    ).rejects.toThrow(/Acknowledge/)
  })

  it("records per-line shipped quantities as a partial fulfilment, in one transaction with an audit row", async () => {
    m.poFindFirst.mockResolvedValue(acked)
    const result = await updateVendorPOFulfillment({
      id: "po-1",
      lines: [{ lineId: "li-1", quantityFulfilled: 3 }],
    })
    expect(result.fulfillmentStatus).toBe("partial")
    expect(m.lineUpdateMany).toHaveBeenCalledTimes(1)
    expect(m.lineUpdateMany.mock.calls[0][0]).toEqual({
      where: { id: "li-1", purchaseOrderId: "po-1", purchaseOrder: { vendorId: "ven-1" } },
      data: { quantityFulfilled: 3 },
    })
    expect(m.poUpdateMany.mock.calls[0][0]).toMatchObject({
      where: { id: "po-1", vendorId: "ven-1", status: "sent", acknowledgedAt: { not: null } },
      data: { fulfillmentStatus: "partial", fulfilledById: "vuser-1" },
    })
    expect(m.auditCreate.mock.calls[0][0].data).toMatchObject({
      action: "purchaseOrder.fulfillmentUpdated",
      metadata: {
        fulfillmentStatusAfter: "partial",
        lines: [{ lineId: "li-1", quantityFulfilledBefore: 0, quantityFulfilledAfter: 3 }],
      },
    })
  })

  it("marks every line shipped", async () => {
    m.poFindFirst.mockResolvedValue(acked)
    const result = await updateVendorPOFulfillment({ id: "po-1", markAllFulfilled: true })
    expect(result.fulfillmentStatus).toBe("fulfilled")
    expect(m.lineUpdateMany).toHaveBeenCalledTimes(2)
  })

  it("refuses more than ordered and lines from another PO", async () => {
    m.poFindFirst.mockResolvedValue(acked)
    await expect(
      updateVendorPOFulfillment({ id: "po-1", lines: [{ lineId: "li-2", quantityFulfilled: 3 }] }),
    ).rejects.toThrow(/exceed/)
    await expect(
      updateVendorPOFulfillment({ id: "po-1", lines: [{ lineId: "li-x", quantityFulfilled: 1 }] }),
    ).rejects.toThrow(/not on this purchase order/)
    expect(m.lineUpdateMany).not.toHaveBeenCalled()
  })
})
