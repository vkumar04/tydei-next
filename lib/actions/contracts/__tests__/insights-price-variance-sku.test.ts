import { describe, it, expect, vi, beforeEach } from "vitest"

const m = vi.hoisted(() => ({
  contractFind: vi.fn(),
  queryRaw: vi.fn(),
  lineFindMany: vi.fn(),
}))

vi.mock("@/lib/db", () => ({
  prisma: {
    contract: { findFirstOrThrow: m.contractFind },
    invoiceLineItem: { findMany: m.lineFindMany },
    cOGRecord: {
      findMany: vi.fn(async () => []),
      aggregate: vi.fn(async () => ({ _sum: { extendedPrice: 0 } })),
    },
    $queryRaw: m.queryRaw,
  },
}))
vi.mock("@/lib/actions/auth", () => ({
  requireFacility: vi.fn(async () => ({ facility: { id: "fac-1" }, user: { id: "u-1" } })),
}))
vi.mock("@/lib/contracts/po-compliance", () => ({
  loadContractPOCompliance: vi.fn(async () => null),
}))

import { getContractInsights } from "@/lib/actions/contracts/insights"

beforeEach(() => {
  vi.clearAllMocks()
  m.contractFind.mockResolvedValue({
    id: "c-1",
    facilityId: "fac-1",
    vendorId: "ven-1",
    additionalVendorIds: [],
    contractType: "usage",
    marketShareCommitment: null,
    productCategory: null,
    contractCategories: [],
    contractFacilities: [],
    pricingItems: [{ vendorItemNo: "AR-8400CDS", unitPrice: 225 }],
  })
  m.queryRaw.mockResolvedValue([{ id: "il-1" }, { id: "il-2" }])
  m.lineFindMany.mockResolvedValue([
    { id: "il-1", vendorItemNo: "ar-8400cds", invoicePrice: 250, invoiceQuantity: 2 },
    { id: "il-2", vendorItemNo: " AR-8400CDS ", invoicePrice: 225, invoiceQuantity: 1 },
  ])
})

describe("getContractInsights price variance", () => {
  it("matches invoice item numbers to contract pricing through normalizeSku", async () => {
    const result = await getContractInsights("c-1")
    expect(result.priceVariance.totalLines).toBe(2)
    expect(result.priceVariance.overchargeTotal).toBeCloseTo(50)

    const [strings, ...values] = m.queryRaw.mock.calls[0] as [TemplateStringsArray, ...unknown[]]
    const sql = strings.join("?")
    expect(sql).toContain('JOIN invoice i ON i.id = il."invoiceId"')
    expect(values).toContainEqual(["ar-8400cds"])
    expect(sql).toContain("= ANY(?::text[])")
    expect(sql).toContain("i.status <> ?")
    expect(values).toContain("void")
    expect(m.lineFindMany.mock.calls[0][0].where).toEqual({
      id: { in: ["il-1", "il-2"] },
      invoice: { facilityId: "fac-1", vendorId: { in: ["ven-1"] }, status: { not: "void" } },
    })
  })
})
