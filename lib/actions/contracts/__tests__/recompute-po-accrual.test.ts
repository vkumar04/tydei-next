import { describe, it, expect, vi, beforeEach } from "vitest"

const { findManyMock, deleteManyMock, createManyMock, contractFindManyMock, queryRawMock, pricingFindManyMock } = vi.hoisted(() => ({
  findManyMock: vi.fn(),
  contractFindManyMock: vi.fn(),
  queryRawMock: vi.fn(),
  pricingFindManyMock: vi.fn(),
  deleteManyMock: vi.fn(),
  createManyMock: vi.fn(),
}))

vi.mock("@/lib/db", () => ({
  prisma: {
    $executeRaw: vi.fn(async () => 0),
    $transaction: async (fn: (tx: unknown) => unknown) =>
      fn((await import("@/lib/db")).prisma),
    pOLineItem: { findMany: findManyMock },
    contract: { findMany: contractFindManyMock },
    contractPricing: { findMany: pricingFindManyMock },
    $queryRaw: queryRawMock,
    rebate: { findMany: vi.fn().mockResolvedValue([]), deleteMany: deleteManyMock, createMany: createManyMock },
  },
}))

import { recomputePoAccrualForTerm } from "@/lib/contracts/recompute/po"

const TERM_BASE = {
  id: "term-1",
  rebateMethod: "cumulative",
  evaluationPeriod: "annual",
  effectiveStart: new Date(Date.UTC(2025, 0, 1)),
  effectiveEnd: new Date(Date.UTC(2026, 11, 31)),
  tiers: [
    {
      tierNumber: 1,
      tierName: "Tier 1",
      spendMin: 0,
      spendMax: 9,
      rebateValue: 50,
    },
    {
      tierNumber: 2,
      tierName: "Tier 2",
      spendMin: 10,
      spendMax: null,
      rebateValue: 200,
    },
  ],
}

function poLine(
  purchaseOrderId: string,
  orderDate: Date,
  over: Partial<{ contractId: string | null; vendorItemNo: string; extendedPrice: number; poContractId: string | null }> = {},
) {
  return {
    purchaseOrderId,
    vendorItemNo: over.vendorItemNo ?? "ITEM-1",
    sku: null,
    unitPrice: 10,
    extendedPrice: over.extendedPrice ?? 10,
    contractId: over.contractId === undefined ? "c-1" : over.contractId,
    purchaseOrder: { orderDate, contractId: over.poContractId ?? null },
  }
}

beforeEach(() => {
  findManyMock.mockReset()
  contractFindManyMock.mockReset().mockResolvedValue([])
  queryRawMock.mockReset().mockResolvedValue([])
  pricingFindManyMock.mockReset().mockResolvedValue([])
  deleteManyMock.mockReset().mockResolvedValue({ count: 0 })
  createManyMock.mockReset().mockResolvedValue({ count: 0 })
})

describe("recomputePoAccrualForTerm", () => {
  it("counts POs and applies cumulative tier rate", async () => {
    findManyMock.mockResolvedValue(
      Array.from({ length: 12 }, (_, i) =>
        poLine(`po-${i}`, new Date(Date.UTC(2025, 5, 1 + (i % 28)))),
      ),
    )
    const r = await recomputePoAccrualForTerm({
      contractId: "c-1",
      vendorId: "v-1",
      facilityId: "f-1",
      contractEffectiveDate: new Date(Date.UTC(2025, 0, 1)),
      contractExpirationDate: new Date(Date.UTC(2026, 11, 31)),
      term: TERM_BASE,
    })
    expect(r.sumEarned).toBe(2_400)
    expect(deleteManyMock).toHaveBeenCalledOnce()
    expect(createManyMock).toHaveBeenCalledOnce()
  })

  it("counts a PO once however many of its lines are on the contract, and never for another contract's lines", async () => {
    const day = new Date(Date.UTC(2025, 5, 1))
    findManyMock.mockResolvedValue([
      ...Array.from({ length: 10 }, (_, i) => poLine(`po-${i}`, day)),
      poLine("po-0", day, { vendorItemNo: "ITEM-2" }),
      poLine("po-other", day, { contractId: "c-other" }),
      poLine("po-other-2", day, { contractId: "c-other" }),
    ])
    const r = await recomputePoAccrualForTerm({
      contractId: "c-1",
      vendorId: "v-1",
      facilityId: "f-1",
      contractEffectiveDate: new Date(Date.UTC(2025, 0, 1)),
      contractExpirationDate: new Date(Date.UTC(2026, 11, 31)),
      term: TERM_BASE,
    })
    expect(r.sumEarned).toBe(2_000)
  })

  it("does not count a PO whose only line is off-contract", async () => {
    const day = new Date(Date.UTC(2025, 5, 1))
    findManyMock.mockResolvedValue([
      poLine("po-1", day),
      poLine("po-off", day, { contractId: null, vendorItemNo: "NOT-PRICED" }),
    ])
    const r = await recomputePoAccrualForTerm({
      contractId: "c-1",
      vendorId: "v-1",
      facilityId: "f-1",
      contractEffectiveDate: new Date(Date.UTC(2025, 0, 1)),
      contractExpirationDate: new Date(Date.UTC(2026, 11, 31)),
      term: TERM_BASE,
    })
    expect(r.sumEarned).toBe(50)
  })

  it("queries pending and committed POs (pending, approved, sent, completed) within the window", async () => {
    findManyMock.mockResolvedValue([])
    await recomputePoAccrualForTerm({
      contractId: "c-1",
      vendorId: "v-1",
      facilityId: "f-1",
      contractEffectiveDate: new Date(Date.UTC(2025, 0, 1)),
      contractExpirationDate: new Date(Date.UTC(2026, 11, 31)),
      term: TERM_BASE,
    })
    const po = findManyMock.mock.calls[0][0].where.purchaseOrder
    expect(po.vendorId).toEqual({ in: ["v-1"] })
    expect(po.facilityId).toBe("f-1")
    expect(po.status.in).toEqual(["pending", "approved", "sent", "completed"])
    expect(po.orderDate.gte).toBeInstanceOf(Date)
    expect(po.orderDate.lte).toBeInstanceOf(Date)
  })

  it("#2: spans the full vendor set for grouped contracts", async () => {
    findManyMock.mockResolvedValue([])
    await recomputePoAccrualForTerm({
      contractId: "c-1",
      vendorId: "v-1",
      vendorIds: ["v-1", "v-2"],
      facilityId: "f-1",
      contractEffectiveDate: new Date(Date.UTC(2025, 0, 1)),
      contractExpirationDate: new Date(Date.UTC(2026, 11, 31)),
      term: TERM_BASE,
    })
    const po = findManyMock.mock.calls[0][0].where.purchaseOrder
    expect(po.vendorId).toEqual({ in: ["v-1", "v-2"] })
  })

  it("idempotent: deletes prior auto-po rows for the term before insert", async () => {
    findManyMock.mockResolvedValue([])
    await recomputePoAccrualForTerm({
      contractId: "c-1",
      vendorId: "v-1",
      facilityId: "f-1",
      contractEffectiveDate: new Date(Date.UTC(2025, 0, 1)),
      contractExpirationDate: new Date(Date.UTC(2026, 11, 31)),
      term: TERM_BASE,
    })
    expect(deleteManyMock).toHaveBeenCalledWith({
      where: {
        contractId: "c-1",
        collectionDate: null,
        OR: [
          { notes: { startsWith: "[auto-po-accrual] term:term-1" } },
          { termId: "term-1", notes: { startsWith: "[auto-true-up]" } },
        ],
      },
    })
  })

  it("noop when window collapses (term ends before contract starts)", async () => {
    findManyMock.mockResolvedValue([])
    const r = await recomputePoAccrualForTerm({
      contractId: "c-1",
      vendorId: "v-1",
      facilityId: "f-1",
      contractEffectiveDate: new Date(Date.UTC(2030, 0, 1)),
      contractExpirationDate: new Date(Date.UTC(2031, 11, 31)),
      term: {
        ...TERM_BASE,
        effectiveStart: new Date(Date.UTC(2020, 0, 1)),
        effectiveEnd: new Date(Date.UTC(2020, 11, 31)),
      },
    })
    expect(r).toEqual({ inserted: 0, sumEarned: 0 })
    expect(findManyMock).not.toHaveBeenCalled()
  })
})
