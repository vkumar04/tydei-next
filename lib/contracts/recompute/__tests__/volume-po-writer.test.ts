import { describe, it, expect, vi, beforeEach } from "vitest"

const m = vi.hoisted(() => ({
  lineFindMany: vi.fn(),
}))

vi.mock("@/lib/db", () => ({
  prisma: {
    pOLineItem: { findMany: m.lineFindMany },
    contract: { findMany: vi.fn(async () => []) },
    contractPricing: { findMany: vi.fn(async () => []) },
    $queryRaw: vi.fn(async () => []),
    rebate: { findMany: vi.fn(async () => []) },
  },
}))

import { computeVolumeFromPurchaseOrders } from "@/lib/contracts/recompute/volume-po-writer"

const term = {
  id: "term-v",
  cptCodes: [],
  vendorId: "v-1",
  volumeType: "purchase_order",
  rebateMethod: "cumulative",
  evaluationPeriod: "annual",
  effectiveStart: new Date(Date.UTC(2025, 0, 1)),
  effectiveEnd: new Date(Date.UTC(2025, 11, 31)),
  tiers: [
    {
      tierNumber: 1,
      tierName: "Tier 1",
      spendMin: 1,
      spendMax: null,
      rebateValue: 0.1,
      rebateType: "percent_of_spend",
    },
  ],
}

function line(
  purchaseOrderId: string,
  contractId: string | null,
  extendedPrice: number,
) {
  return {
    purchaseOrderId,
    vendorItemNo: "ITEM-1",
    sku: null,
    unitPrice: extendedPrice,
    extendedPrice,
    contractId,
    purchaseOrder: { orderDate: new Date(Date.UTC(2025, 3, 1)), contractId: null },
  }
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe("computeVolumeFromPurchaseOrders", () => {
  it("counts pending and committed POs with a line on this contract and sums only those lines' spend", async () => {
    m.lineFindMany.mockResolvedValue([
      line("po-1", "c-1", 1000),
      line("po-1", "c-other", 5000),
      line("po-2", "c-1", 500),
      line("po-3", "c-other", 9000),
    ])
    const write = await computeVolumeFromPurchaseOrders({
      contractId: "c-1",
      facilityId: "f-1",
      contractEffectiveDate: new Date(Date.UTC(2025, 0, 1)),
      contractExpirationDate: new Date(Date.UTC(2025, 11, 31)),
      asOf: new Date(Date.UTC(2026, 0, 15)),
      term,
    })
    expect(write.sumEarned).toBeCloseTo(150)
    expect(write.rows[0].notes).toContain("· 2 POs ·")
    const po = m.lineFindMany.mock.calls[0][0].where.purchaseOrder
    expect(po.status).toEqual({ in: ["pending", "approved", "sent", "completed"] })
    expect(po.vendorId).toEqual({ in: ["v-1"] })
  })
})
