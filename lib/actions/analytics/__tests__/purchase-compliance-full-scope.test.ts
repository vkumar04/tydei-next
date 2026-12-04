import { describe, it, expect, vi, beforeEach } from "vitest"

type CogRow = {
  id: string
  vendorId: string | null
  vendorName: string | null
  vendorItemNo: string | null
  unitCost: number
  quantity: number
  transactionDate: Date
}

type ContractRow = {
  id: string
  vendorId: string
  effectiveDate: Date
  expirationDate: Date
  pricingItems: Array<{ vendorItemNo: string; unitPrice: number }>
}

let cogRows: CogRow[] = []
let contractRows: ContractRow[] = []

const cogFindManyMock = vi.fn(
  async (args: {
    where: { facilityId: string; transactionDate: { gte: Date; lte: Date } }
    take: number
    cursor?: { id: string }
    skip?: number
  }): Promise<CogRow[]> => {
    const start = args.cursor
      ? cogRows.findIndex((r) => r.id === args.cursor!.id) + (args.skip ?? 0)
      : 0
    return cogRows.slice(start, start + args.take)
  },
)

vi.mock("@/lib/db", () => ({
  prisma: {
    contract: { findMany: vi.fn(async () => contractRows) },
    cOGRecord: { findMany: (args: unknown) => cogFindManyMock(args as never) },
  },
}))

vi.mock("@/lib/actions/auth", () => ({
  requireFacility: vi.fn(async () => ({
    facility: { id: "fac-1" },
    user: { id: "user-1" },
  })),
}))

vi.mock("@/lib/actions/analytics/_telemetry", () => ({
  withTelemetry: (_n: string, _ctx: unknown, fn: () => Promise<unknown>) => fn(),
}))

vi.mock("@/lib/serialize", () => ({ serialize: <T,>(v: T) => v }))

import { evaluatePurchaseCompliance } from "@/lib/actions/analytics/purchase-compliance"

async function okReport(input: Parameters<typeof evaluatePurchaseCompliance>[0]) {
  const result = await evaluatePurchaseCompliance(input)
  if (!result.ok) throw new Error(result.error)
  return result
}

const WINDOW = { fromDate: "2026-01-01", toDate: "2026-12-31" }

function offContractRows(n: number, prefix = "cog"): CogRow[] {
  return Array.from({ length: n }, (_, i) => ({
    id: `${prefix}-${i}`,
    vendorId: "v-unknown",
    vendorName: "Rogue Supply",
    vendorItemNo: `SKU-${i}`,
    unitCost: 100,
    quantity: 1,
    transactionDate: new Date("2026-06-01"),
  }))
}

function compliantRows(n: number, prefix = "ok"): CogRow[] {
  return Array.from({ length: n }, (_, i) => ({
    id: `${prefix}-${i}`,
    vendorId: "v-1",
    vendorName: "Arthrex",
    vendorItemNo: "SKU-ON",
    unitCost: 100,
    quantity: 1,
    transactionDate: new Date("2026-06-02"),
  }))
}

beforeEach(() => {
  vi.clearAllMocks()
  cogRows = []
  contractRows = [
    {
      id: "c-1",
      vendorId: "v-1",
      effectiveDate: new Date("2026-01-01"),
      expirationDate: new Date("2027-01-01"),
      pricingItems: [{ vendorItemNo: "SKU-ON", unitPrice: 100 }],
    },
  ]
})

describe("evaluatePurchaseCompliance — totals cover the whole window", () => {
  it("counts every purchase in the window, not the audit sample", async () => {
    cogRows = offContractRows(1200)

    const report = await okReport({ ...WINDOW, limit: 500 })

    expect(report.totalPurchases).toBe(1200)
    expect(report.audits).toHaveLength(500)
    expect(report.auditSampleLimit).toBe(500)
    expect(report.auditSampleTruncated).toBe(true)
    expect(report.scanTruncated).toBe(false)
  })

  it("violation counters keep climbing past the audit-sample cap", async () => {
    cogRows = offContractRows(1200)

    const report = await okReport({ ...WINDOW, limit: 500 })

    expect(report.criticalCount).toBe(1200)
    expect(report.byType.OFF_CONTRACT_VENDOR).toBe(1200)
    expect(report.compliantPurchases).toBe(0)
    expect(report.complianceRatePct).toBe(0)
  })

  it("the rate's denominator is the window, never the capped sample", async () => {
    cogRows = [...compliantRows(500), ...offContractRows(700)]

    const report = await okReport({ ...WINDOW, limit: 500 })

    expect(report.audits).toHaveLength(500)
    expect(report.audits.every((a) => a.isCompliant)).toBe(true)
    expect(report.totalPurchases).toBe(1200)
    expect(report.compliantPurchases).toBe(500)
    expect(report.complianceRatePct).toBe(41.7)
  })

  it("compliant + violating counts sum to the full window total", async () => {
    cogRows = [...compliantRows(900), ...offContractRows(300)]

    const report = await okReport({ ...WINDOW, limit: 100 })

    expect(report.compliantPurchases + report.criticalCount).toBe(
      report.totalPurchases,
    )
    expect(report.totalPurchases).toBe(1200)
    expect(report.audits).toHaveLength(100)
  })

  it("never issues a capped COG read (pages until the window is drained)", async () => {
    cogRows = offContractRows(4500)

    await evaluatePurchaseCompliance({ ...WINDOW, limit: 500 })

    const takes = cogFindManyMock.mock.calls.map(
      ([args]) => (args as { take: number }).take,
    )
    expect(takes).not.toContain(500)
    expect(cogFindManyMock.mock.calls.length).toBeGreaterThan(1)
    const cursors = cogFindManyMock.mock.calls
      .slice(1)
      .map(([args]) => (args as { cursor?: { id: string } }).cursor)
    expect(cursors.every((c) => c != null)).toBe(true)
  })

  it("does not truncate when the window fits inside the sample", async () => {
    cogRows = compliantRows(12)

    const report = await okReport({ ...WINDOW, limit: 500 })

    expect(report.totalPurchases).toBe(12)
    expect(report.audits).toHaveLength(12)
    expect(report.auditSampleTruncated).toBe(false)
    expect(report.complianceRatePct).toBe(100)
  })

  it("empty window reports zero purchases and no rate", async () => {
    const report = await okReport(WINDOW)

    expect(report.totalPurchases).toBe(0)
    expect(report.audits).toEqual([])
    expect(report.auditSampleTruncated).toBe(false)
    expect(report.complianceRatePct).toBeNull()
  })

  it("scopes the COG read to the caller's facility on every chunk", async () => {
    cogRows = offContractRows(3000)

    await evaluatePurchaseCompliance(WINDOW)

    expect(cogFindManyMock.mock.calls.length).toBeGreaterThan(1)
    for (const [args] of cogFindManyMock.mock.calls) {
      expect((args as { where: { facilityId: string } }).where.facilityId).toBe(
        "fac-1",
      )
    }
  })
})

describe("evaluatePurchaseCompliance — matching-engine statuses", () => {
  function engineRow(
    id: string,
    matchStatus: string,
    extra: Partial<{
      variancePercent: number
      uomMismatch: boolean
      vendorId: string
      vendorItemNo: string
      transactionDate: Date
    }> = {},
  ) {
    return {
      id,
      vendorId: extra.vendorId ?? "v-1",
      vendorName: "Arthrex",
      vendorItemNo: extra.vendorItemNo ?? "SKU-ON",
      unitCost: 100,
      quantity: 1,
      transactionDate: extra.transactionDate ?? new Date("2026-06-03"),
      matchStatus,
      variancePercent: extra.variancePercent ?? null,
      uomMismatch: extra.uomMismatch ?? false,
      contractPrice: 100,
    }
  }

  it("counts unapproved items as non-compliant and discounts as compliant", async () => {
    cogRows = [
      engineRow("a", "on_contract"),
      engineRow("b", "off_contract_item"),
      engineRow("c", "price_variance", { variancePercent: -12 }),
      engineRow("d", "price_variance", { variancePercent: 9 }),
      engineRow("e", "off_contract_item", { vendorId: "v-none" }),
    ] as unknown as CogRow[]

    const report = await okReport(WINDOW)

    expect(report.totalPurchases).toBe(5)
    expect(report.compliantPurchases).toBe(2)
    expect(report.complianceRatePct).toBe(40)
    expect(report.byType).toEqual({
      UNAPPROVED_ITEM: 1,
      PRICE_VARIANCE: 1,
      OFF_CONTRACT_VENDOR: 1,
    })
  })

  it("judges rows the matcher's fallbacks matched, and out-of-scope rows, against the contracts themselves", async () => {
    cogRows = [
      engineRow("fallback-on", "on_contract", { vendorItemNo: "SKU-PRICING-FILE" }),
      engineRow("fallback-pv", "price_variance", { vendorItemNo: "SKU-PRICING-FILE", variancePercent: 3 }),
      engineRow("category-miss", "out_of_scope"),
      engineRow("out-of-term", "out_of_scope", { transactionDate: new Date("2025-06-03") }),
    ] as unknown as CogRow[]

    const report = await okReport({ fromDate: "2025-01-01", toDate: "2026-12-31" })

    expect(report.totalPurchases).toBe(4)
    expect(report.compliantPurchases).toBe(1)
    expect(report.byType).toEqual({ UNAPPROVED_ITEM: 2, OUT_OF_PERIOD: 1 })
  })

  it("matches pending rows against contract pricing through normalizeSku", async () => {
    cogRows = [
      {
        id: "p-1",
        vendorId: "v-1",
        vendorName: "Arthrex",
        vendorItemNo: " sku-on ",
        unitCost: 100,
        quantity: 1,
        transactionDate: new Date("2026-06-02"),
      },
    ]
    const report = await okReport(WINDOW)
    expect(report.compliantPurchases).toBe(1)
  })

  it("keeps an in-term purchase compliant on a contract that has since expired", async () => {
    const { prisma } = await import("@/lib/db")
    const findMany = vi.mocked(prisma.contract.findMany)
    contractRows = [
      {
        id: "c-old",
        vendorId: "v-1",
        effectiveDate: new Date("2025-01-01"),
        expirationDate: new Date("2025-12-31"),
        pricingItems: [{ vendorItemNo: "SKU-ON", unitPrice: 100 }],
      },
    ]
    cogRows = [
      {
        id: "in-term",
        vendorId: "v-1",
        vendorName: "Arthrex",
        vendorItemNo: "SKU-ON",
        unitCost: 100,
        quantity: 1,
        transactionDate: new Date("2025-06-02"),
      },
    ]

    const report = await okReport({ fromDate: "2025-01-01", toDate: "2025-12-31" })

    expect(report.compliantPurchases).toBe(1)
    const where = JSON.stringify(findMany.mock.calls.at(-1)?.[0])
    expect(where).toContain('"status":"expired"')
  })

  it("refuses an inverted date range instead of reporting 100%", async () => {
    const result = await evaluatePurchaseCompliance({
      fromDate: "2026-12-31",
      toDate: "2026-01-01",
    })
    expect(result.ok).toBe(false)
    expect(result.ok ? "" : result.error).toMatch(/start date must be on or before the end date/i)
    expect(cogFindManyMock).not.toHaveBeenCalled()
  })
})
