import { describe, it, expect, vi, beforeEach } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import type { BulkImportInput } from "@/lib/validators/cog-records"

type Where = Record<string, unknown>

type FixtureContract = {
  id: string
  name: string
  contractType: string
  facilityId: string
  status: string
  vendorId: string
  additionalVendorIds: string[]
  productCategoryId: string | null
  productCategory: { name: string } | null
  contractFacilities: { facilityId: string }[]
}

const contract = (
  id: string,
  vendorId: string,
  extra: Partial<FixtureContract> = {},
): FixtureContract => ({
  id,
  name: id,
  contractType: "usage",
  facilityId: "fac-1",
  status: "active",
  vendorId,
  additionalVendorIds: [],
  productCategoryId: null,
  productCategory: null,
  contractFacilities: [],
  ...extra,
})

const fixtures: FixtureContract[] = [
  contract("c-a", "ven-v"),
  contract("c-b", "ven-v", { status: "expired" }),
  contract("c-grouped", "ven-w", { additionalVendorIds: ["ven-v"] }),
  contract("c-draft", "ven-v", { status: "draft" }),
  contract("c-other-vendor", "ven-x"),
  contract("c-other-facility", "ven-v", { facilityId: "fac-2" }),
]

function matches(c: FixtureContract, where: Where): boolean {
  return Object.entries(where).every(([key, cond]) => {
    if (key === "AND") return (cond as Where[]).every((w) => matches(c, w))
    if (key === "OR") return (cond as Where[]).some((w) => matches(c, w))
    if (key === "id") return (cond as { in: string[] }).in.includes(c.id)
    if (key === "facilityId") {
      return typeof cond === "string"
        ? c.facilityId === cond
        : (cond as { in: string[] }).in.includes(c.facilityId)
    }
    if (key === "status") return (cond as { in: string[] }).in.includes(c.status)
    if (key === "vendorId") return (cond as { in: string[] }).in.includes(c.vendorId)
    if (key === "additionalVendorIds") {
      return (cond as { hasSome: string[] }).hasSome.some((v) => c.additionalVendorIds.includes(v))
    }
    if (key === "productCategoryId") return c.productCategoryId !== null
    if (key === "contractFacilities") {
      const some = (cond as { some: { facilityId: string | { in: string[] } } }).some.facilityId
      return c.contractFacilities.some((cf) =>
        typeof some === "string" ? cf.facilityId === some : some.in.includes(cf.facilityId),
      )
    }
    throw new Error(`unsupported where key ${key}`)
  })
}

const recomputeAccrual = vi.hoisted(() =>
  vi.fn(async (_contractId: string, _facilityId: string) => undefined),
)

vi.mock("@/lib/db", () => ({
  prisma: {
    cOGRecord: {
      createMany: async (args: { data: unknown[] }) => ({ count: args.data.length }),
      findMany: async () => [],
      count: async () => 0,
      updateMany: async () => ({ count: 0 }),
    },
    productBenchmark: { findMany: async () => [] },
    contract: {
      findMany: async (args: { where: Where }) => fixtures.filter((c) => matches(c, args.where)),
    },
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
  invalidateFacilitiesAnalytics: async () => undefined,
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
import { recomputeAccrualsAfterCogChange } from "@/lib/contracts/recompute/after-cog-change"

const root = join(import.meta.dirname, "..", "..", "..", "..")
const src = (p: string) => readFileSync(join(root, p), "utf8")

const unmatchedImport: BulkImportInput = {
  facilityId: "fac-1",
  duplicateStrategy: "keep_both",
  records: [
    {
      inventoryNumber: "INV-9",
      inventoryDescription: "Unlisted item",
      vendorId: "ven-v",
      unitCost: 250,
      quantity: 2,
      transactionDate: "2026-03-01",
    },
  ],
}

const recomputed = () => recomputeAccrual.mock.calls.map(([id]) => id).sort()

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, "info").mockImplementation(() => {})
})

describe("F1 — a COG change recomputes every engine-eligible contract covering its vendor", () => {
  it("a COG import of an unmatched row for vendor V recomputes every engine-eligible contract covering V at the facility", async () => {
    const result = await bulkImportCOGRecords(unmatchedImport)
    expect(result.recomputeFailures).toEqual([])
    expect(recomputed()).toEqual(["c-a", "c-b", "c-grouped"])
    for (const [, facilityId] of recomputeAccrual.mock.calls) expect(facilityId).toBe("fac-1")
  })

  it("recomputeAccrualsAfterCogChange recomputes every contract of the vendor, so a row moving from unmatched to B also recomputes its sibling A", async () => {
    const report = await recomputeAccrualsAfterCogChange("fac-1", ["ven-v"])
    expect(report.failures).toEqual([])
    expect([...report.recomputedContractIds].sort()).toEqual(["c-a", "c-b", "c-grouped"])
    expect(recomputed()).toEqual(["c-a", "c-b", "c-grouped"])
  })

  it("has no option to narrow the recompute to the contracts whose matches changed", () => {
    expect(src("lib/contracts/recompute/after-cog-change.ts")).not.toContain("onlyContractIds")
  })

  it.each([
    ["lib/actions/cog-match.ts", "recomputeAccrualsAfterCogChange(facility.id, contractedVendorIds)"],
    ["lib/actions/cog-import/enrich-batch.ts", "recomputeAccrualsAfterCogChange(facility.id, vendorIds)"],
    ["lib/actions/cog-import/backfill.ts", "recomputeAccrualsAfterCogChange(facility.id, distinctVendors)"],
  ])("%s recomputes by facility and vendors with no contract filter", (file, call) => {
    const text = src(file)
    expect(text).toContain(call)
    expect(text).not.toContain("onlyContractIds")
    expect(text).not.toMatch(/recomputeAccrualsAfterCogChange\([^)]*changedContractIds/)
  })
})
