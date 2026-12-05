import { describe, it, expect, vi, beforeEach } from "vitest"

const m = vi.hoisted(() => ({
  contractFind: vi.fn(),
  cogFindMany: vi.fn(),
  cogAggregate: vi.fn(),
}))

vi.mock("@/lib/db", () => ({
  prisma: {
    contract: { findFirstOrThrow: m.contractFind },
    invoiceLineItem: { findMany: vi.fn(async () => []) },
    cOGRecord: { findMany: m.cogFindMany, aggregate: m.cogAggregate },
    $queryRaw: vi.fn(async () => []),
  },
}))
vi.mock("@/lib/actions/auth", () => ({
  requireFacility: vi.fn(async () => ({ facility: { id: "fac-1" }, user: { id: "u-1" } })),
}))
vi.mock("@/lib/contracts/po-compliance", () => ({
  loadContractPOCompliance: vi.fn(async () => null),
}))

import { getContractInsights } from "@/lib/actions/contracts/insights"

function baseContract(categoryName: string | null) {
  return {
    id: "c-1",
    facilityId: "fac-1",
    vendorId: "ven-1",
    additionalVendorIds: [],
    contractType: "usage",
    marketShareCommitment: null,
    productCategory: categoryName ? { name: categoryName } : null,
    contractCategories: [],
    contractFacilities: [],
    pricingItems: [],
  }
}

function expectBoundedAtNow(where: { transactionDate?: { lte?: Date; gte?: Date } }) {
  expect(where.transactionDate?.lte).toBeInstanceOf(Date)
  expect(Math.abs(where.transactionDate!.lte!.getTime() - Date.now())).toBeLessThan(60_000)
  expect(where.transactionDate?.gte).toBeUndefined()
}

beforeEach(() => {
  vi.clearAllMocks()
  m.cogFindMany.mockResolvedValue([{ category: "Joint Replacement" }])
  m.cogAggregate.mockResolvedValue({ _sum: { extendedPrice: 100 } })
})

describe("getContractInsights market share window", () => {
  it("bounds the category-scoped aggregates at today and keeps the lifetime start", async () => {
    m.contractFind.mockResolvedValue(baseContract("Joint Replacement"))
    await getContractInsights("c-1")
    expect(m.cogAggregate).toHaveBeenCalledTimes(2)
    for (const call of m.cogAggregate.mock.calls) expectBoundedAtNow(call[0].where)
  })

  it("bounds the vendor-total fallback aggregates at today", async () => {
    m.contractFind.mockResolvedValue(baseContract(null))
    await getContractInsights("c-1")
    expect(m.cogAggregate).toHaveBeenCalledTimes(2)
    for (const call of m.cogAggregate.mock.calls) expectBoundedAtNow(call[0].where)
  })
})
