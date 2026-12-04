import { describe, it, expect, vi, beforeEach } from "vitest"
import { renderToStaticMarkup } from "react-dom/server"

const year = new Date().getUTCFullYear()
const projectionMock = vi.hoisted(() => vi.fn())
let contractRow: Record<string, unknown>

vi.mock("@/lib/db", () => ({
  prisma: {
    contract: { findFirstOrThrow: vi.fn(async () => contractRow) },
    contractPricing: {
      findMany: vi.fn(async () => [
        { id: "p1", vendorItemNo: "SKU-A", carveOutPercent: 0.05, createdAt: new Date() },
        { id: "p2", vendorItemNo: "sku-a ", carveOutPercent: 0.05, createdAt: new Date() },
        { id: "p3", vendorItemNo: "SKU-B", carveOutPercent: 0.04, createdAt: new Date() },
      ]),
    },
  },
}))

vi.mock("@/lib/actions/auth", () => ({
  requireFacility: vi.fn(async () => ({ facility: { id: "fac-1" }, user: { id: "u-1" } })),
}))

vi.mock("@/lib/contracts/recompute/carve-out", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/contracts/recompute/carve-out")>()),
  computeCarveOutOpenPeriodProjection: projectionMock,
}))

import { getCarveOutRebateSummary } from "@/lib/actions/contracts/carve-out"
import { CarveOutRebateSection } from "@/components/contracts/contract-performance-card"
import { isCarveOutTermLedgerRow } from "@/lib/contracts/carve-out-ledger"

const closed = (m: number) => new Date(Date.UTC(year - 1, m, 28))

function contract(overrides: Record<string, unknown> = {}) {
  return {
    id: "c-1",
    status: "active",
    vendorId: "v-1",
    additionalVendorIds: [],
    facilityId: "fac-1",
    effectiveDate: new Date(Date.UTC(year - 1, 0, 1)),
    expirationDate: new Date(Date.UTC(year + 2, 0, 1)),
    contractFacilities: [],
    terms: [{ id: "t-carve", evaluationPeriod: "quarterly", effectiveStart: null, effectiveEnd: null }],
    rebates: [
      { rebateEarned: 1_000, payPeriodEnd: closed(2), notes: "[auto-carve-out-accrual] term:t-carve · Q1" },
      { rebateEarned: 1_500, payPeriodEnd: closed(5), notes: "[auto-carve-out-accrual] term:t-carve · Q2" },
      { rebateEarned: -200, payPeriodEnd: closed(5), notes: "[auto-true-up] term:t-carve · recomputed" },
      { rebateEarned: 9_000, payPeriodEnd: closed(5), notes: "[auto-accrual] term:t-spend · Q2" },
      { rebateEarned: 700, payPeriodEnd: closed(5), notes: "[auto-carve-out-accrual] term:t-carve-old · Q2" },
      { rebateEarned: 5_000, payPeriodEnd: new Date(Date.UTC(year + 1, 0, 1)), notes: "[auto-carve-out-accrual] term:t-carve · open" },
    ],
    ...overrides,
  }
}

describe("getCarveOutRebateSummary — earned from the ledger, projection separate", () => {
  beforeEach(() => {
    projectionMock.mockReset()
    contractRow = contract()
  })

  it("earned is the closed carve-out ledger rows (true-ups net), never the live engine or other terms", async () => {
    projectionMock.mockResolvedValue({
      termId: "t-carve",
      periodStart: new Date(Date.UTC(year, 0, 1)),
      periodEnd: new Date(Date.UTC(year, 2, 31)),
      amount: 640.5,
    })
    const s = await getCarveOutRebateSummary("c-1")
    expect(s.earned).toBe(2_300)
    expect(s.projected).toBe(640.5)
    expect(s.projectedPeriodStart).toBe(new Date(Date.UTC(year, 0, 1)).toISOString())
    expect(s.carvedOutSkuCount).toBe(2)
    expect(projectionMock).toHaveBeenCalledWith(
      expect.objectContaining({ contractId: "c-1", facilityIds: ["fac-1"], vendorIds: ["v-1"] }),
    )
  })

  it("shows no projection on a contract that is not in force", async () => {
    contractRow = contract({ status: "expired" })
    projectionMock.mockResolvedValue({ termId: "t-carve", periodStart: new Date(), periodEnd: new Date(), amount: 10 })
    const s = await getCarveOutRebateSummary("c-1")
    expect(s.projected).toBeNull()
    expect(s.earned).toBe(2_300)
  })

  it("has nothing to report without a carve-out term", async () => {
    contractRow = contract({ terms: [] })
    const s = await getCarveOutRebateSummary("c-1")
    expect(s.hasCarveOutTerm).toBe(false)
    expect(s.earned).toBe(0)
    expect(s.carvedOutSkuCount).toBe(0)
    expect(projectionMock).not.toHaveBeenCalled()
  })

  it("the card labels the two figures Earned and Projected", () => {
    const html = renderToStaticMarkup(
      <CarveOutRebateSection
        summary={{
          hasCarveOutTerm: true,
          carvedOutSkuCount: 2,
          earned: 2_300,
          projected: 640.5,
          projectedPeriodStart: `${year}-01-01T00:00:00.000Z`,
          projectedPeriodEnd: `${year}-03-31T00:00:00.000Z`,
        }}
      />,
    )
    expect(html).toContain("Earned (closed periods)")
    expect(html).toContain("$2,300")
    expect(html).toContain("Projected (open period)")
    expect(html).toContain("$641")
  })

  it("matches a ledger row to its term exactly, not by id prefix", () => {
    const ids = new Set(["t-carve"])
    expect(isCarveOutTermLedgerRow("[auto-carve-out-accrual] term:t-carve · Q1", ids)).toBe(true)
    expect(isCarveOutTermLedgerRow("[auto-carve-out-accrual] term:t-carve", ids)).toBe(true)
    expect(isCarveOutTermLedgerRow("[auto-carve-out-accrual] term:t-carve-old · Q1", ids)).toBe(false)
    expect(isCarveOutTermLedgerRow("[auto-accrual] term:t-carve · Q1", ids)).toBe(false)
    expect(isCarveOutTermLedgerRow(null, ids)).toBe(false)
  })
})
