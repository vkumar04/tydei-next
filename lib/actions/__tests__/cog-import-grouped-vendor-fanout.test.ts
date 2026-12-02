import { describe, it, expect, vi, beforeEach } from "vitest"
import type { BulkImportInput } from "@/lib/validators/cog-records"

type FixtureContract = {
  id: string
  name: string
  facilityId: string
  status: string
  vendorId: string
  additionalVendorIds: string[]
  productCategoryId: string | null
  productCategory: { name: string } | null
  contractFacilities?: { facilityId: string }[]
}

type Where = Record<string, unknown>

const fixtures: FixtureContract[] = [
  {
    id: "c-tie-in",
    name: "Stryker tie-in",
    facilityId: "fac-1",
    status: "active",
    vendorId: "ven-stryker",
    additionalVendorIds: ["ven-addl", "ven-other"],
    productCategoryId: "cat-1",
    productCategory: { name: "Spine" },
  },
  {
    id: "c-primary",
    name: "Primary vendor",
    facilityId: "fac-1",
    status: "active",
    vendorId: "ven-addl",
    additionalVendorIds: [],
    productCategoryId: null,
    productCategory: null,
  },
  {
    id: "c-unrelated",
    name: "Unrelated",
    facilityId: "fac-1",
    status: "active",
    vendorId: "ven-x",
    additionalVendorIds: ["ven-y"],
    productCategoryId: "cat-2",
    productCategory: { name: "Ortho" },
  },
  {
    id: "c-other-facility",
    name: "Other facility",
    facilityId: "fac-2",
    status: "active",
    vendorId: "ven-stryker",
    additionalVendorIds: ["ven-addl"],
    productCategoryId: "cat-1",
    productCategory: { name: "Spine" },
  },
  {
    id: "c-shared-secondary",
    name: "Shared with fac-1 as a participant",
    facilityId: "fac-3",
    status: "active",
    vendorId: "ven-addl",
    additionalVendorIds: [],
    productCategoryId: null,
    productCategory: null,
    contractFacilities: [{ facilityId: "fac-1" }],
  },
]

function matches(c: FixtureContract, where: Where): boolean {
  return Object.entries(where).every(([key, cond]) => {
    if (key === "AND") return (cond as Where[]).every((w) => matches(c, w))
    if (key === "OR") return (cond as Where[]).some((w) => matches(c, w))
    if (key === "facilityId") return c.facilityId === cond
    if (key === "status") return (cond as { in: string[] }).in.includes(c.status)
    if (key === "vendorId") return (cond as { in: string[] }).in.includes(c.vendorId)
    if (key === "additionalVendorIds") {
      return (cond as { hasSome: string[] }).hasSome.some((v) =>
        c.additionalVendorIds.includes(v),
      )
    }
    if (key === "productCategoryId") return c.productCategoryId !== null
    if (key === "contractFacilities") {
      const target = (cond as { some: { facilityId: string } }).some.facilityId
      return (c.contractFacilities ?? []).some((cf) => cf.facilityId === target)
    }
    throw new Error(`unsupported where key ${key}`)
  })
}

const db = vi.hoisted(() => ({
  contractFindMany: vi.fn(),
  cogUpdateMany: vi.fn(async (_args: unknown) => ({ count: 0 })),
}))
const invalidateFacilities = vi.hoisted(() =>
  vi.fn(async (_ids: Iterable<string | null | undefined>) => undefined),
)
const recomputeAccrual = vi.hoisted(() =>
  vi.fn(async (_contractId: string, _facilityId: string) => undefined),
)

vi.mock("@/lib/db", () => ({
  prisma: {
    cOGRecord: {
      createMany: async (args: { data: unknown[] }) => ({ count: args.data.length }),
      findMany: async () => [],
      count: async () => 0,
      updateMany: db.cogUpdateMany,
    },
    productBenchmark: { findMany: async () => [] },
    contract: { findMany: db.contractFindMany },
    $transaction: async () => [],
  },
}))
vi.mock("@/lib/actions/auth", () => ({
  requireFacility: async () => ({ facility: { id: "fac-1" }, user: { id: "user-1" } }),
}))
vi.mock("@/lib/actions/auth-permissions", () => ({ requireCanMutate: async () => undefined }))
vi.mock("@/lib/audit", () => ({ logAudit: async () => undefined }))
vi.mock("@/lib/actions/analytics/_cache", () => ({
  invalidateFacilityAnalytics: async () => undefined,
  invalidateFacilitiesAnalytics: invalidateFacilities,
}))
vi.mock("@/lib/vendors/resolve", () => ({ resolveVendorIdsBulk: async () => new Map() }))
vi.mock("@/lib/cog/recompute", () => ({ recomputeMatchStatusesForVendor: async () => undefined }))
vi.mock("@/lib/case-costing/recompute-supply", () => ({
  recomputeCaseSupplyContractStatus: async () => undefined,
}))
vi.mock("@/lib/contracts/refresh-metrics-for-vendor", () => ({
  refreshContractMetricsForVendor: async () => ({
    refreshed: 0,
    changed: 0,
    errored: 0,
    changedContractIds: [],
    failures: [],
  }),
  recomputeShortfallLedgersForContracts: async () => [],
}))
vi.mock("@/lib/contracts/recompute/accrual-engine", () => ({
  recomputeAccrualForContractWithFacility: recomputeAccrual,
}))
vi.mock("@/lib/alerts/synthesize-persist", () => ({
  runAlertSynthesisForFacility: async () => undefined,
}))

import { bulkImportCOGRecords } from "@/lib/actions/cog-import"

const input: BulkImportInput = {
  facilityId: "fac-1",
  duplicateStrategy: "keep_both",
  records: [
    {
      inventoryNumber: "INV-1",
      inventoryDescription: "Cage",
      vendorId: "ven-addl",
      unitCost: 100,
      quantity: 1,
      transactionDate: "2026-03-01",
    },
  ],
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, "info").mockImplementation(() => {})
  db.contractFindMany.mockImplementation(async (args: { where: Where }) =>
    fixtures.filter((c) => matches(c, args.where)),
  )
})

describe("bulkImportCOGRecords — grouped-vendor fan-out", () => {
  it("re-accrues a contract that lists the imported vendor only in additionalVendorIds", async () => {
    const result = await bulkImportCOGRecords(input)
    expect(result.recomputeFailures).toEqual([])
    const recomputed = recomputeAccrual.mock.calls.map(([contractId]) => contractId)
    expect(recomputed).toEqual(expect.arrayContaining(["c-tie-in", "c-primary"]))
    expect(recomputed).not.toContain("c-unrelated")
    expect(recomputed).not.toContain("c-other-facility")
    for (const [, facilityId] of recomputeAccrual.mock.calls) expect(facilityId).toBe("fac-1")
  })

  it("re-accrues a multi-facility contract the importing facility participates in as a secondary", async () => {
    await bulkImportCOGRecords(input)
    const recomputed = recomputeAccrual.mock.calls.map(([contractId]) => contractId)
    expect(recomputed).toContain("c-shared-secondary")
  })

  it("invalidates analytics for every facility participating in a recomputed contract", async () => {
    await bulkImportCOGRecords(input)
    expect(invalidateFacilities).toHaveBeenCalledTimes(1)
    const ids = [...invalidateFacilities.mock.calls[0][0]]
    expect(ids).toEqual(expect.arrayContaining(["fac-1", "fac-3"]))
    expect(ids).not.toContain("fac-2")
  })

  it("backfills category from a grouped contract covering the imported vendor", async () => {
    await bulkImportCOGRecords(input)
    expect(db.cogUpdateMany).toHaveBeenCalledWith({
      where: { facilityId: "fac-1", contractId: "c-tie-in", category: null },
      data: { category: "Spine" },
    })
    expect(db.cogUpdateMany).toHaveBeenCalledTimes(1)
  })
})
