import { describe, it, expect, vi, beforeEach } from "vitest"

type Row = Record<string, unknown>

const h = vi.hoisted(() => {
  const state = {
    contract: null as Row | null,
    cog: [] as Row[],
    rebates: [] as Row[],
    engineCalls: [] as { contractId: string; facilityId: string }[],
    failEngine: false,
  }
  const matchesCond = (value: unknown, cond: unknown): boolean => {
    if (cond === undefined) return true
    if (cond === null) return value === null || value === undefined
    if (cond instanceof Date) return value instanceof Date && value.getTime() === cond.getTime()
    if (typeof cond === "object") {
      const c = cond as {
        in?: unknown[]
        gte?: Date
        lte?: Date
        gt?: Date
        startsWith?: string
        not?: unknown
      }
      if (c.in && !c.in.includes(value)) return false
      if (c.gte && (value as Date).getTime() < c.gte.getTime()) return false
      if (c.lte && (value as Date).getTime() > c.lte.getTime()) return false
      if (c.gt && (value as Date).getTime() <= c.gt.getTime()) return false
      if (c.startsWith !== undefined && !String(value ?? "").startsWith(c.startsWith)) return false
      if ("not" in c && c.not === null && (value === null || value === undefined)) return false
      return true
    }
    return value === cond
  }
  const matches = (row: Row, where: Row | undefined): boolean => {
    if (!where) return true
    for (const [key, cond] of Object.entries(where)) {
      if (key === "OR") {
        if (!(cond as Row[]).some((c) => matches(row, c))) return false
        continue
      }
      if (key === "AND") {
        if (!(cond as Row[]).every((c) => matches(row, c))) return false
        continue
      }
      if (!matchesCond(row[key], cond)) return false
    }
    return true
  }
  const ownedBy = (facilityId: string) =>
    state.contract !== null &&
    (state.contract.facilityId === facilityId ||
      (state.contract.contractFacilities as { facilityId: string }[]).some(
        (f) => f.facilityId === facilityId,
      ))
  const rebate = {
    findMany: async ({ where }: { where: Row }) => state.rebates.filter((r) => matches(r, where)),
    deleteMany: async ({ where }: { where: Row }) => {
      const before = state.rebates.length
      state.rebates = state.rebates.filter((r) => !matches(r, where))
      return { count: before - state.rebates.length }
    },
    createMany: async ({ data }: { data: Row[] }) => {
      state.rebates.push(...data.map((d) => ({ collectionDate: null, termId: null, ...d })))
      return { count: data.length }
    },
    aggregate: async ({ where }: { where: Row }) => ({
      _sum: {
        rebateEarned: state.rebates
          .filter((r) => matches(r, where))
          .reduce((s, r) => s + Number(r.rebateEarned), 0),
      },
    }),
  }
  const contract = {
    findUnique: async ({ where }: { where: { id: string; OR?: Row[] } }) => {
      if (!state.contract || state.contract.id !== where.id) return null
      if (where.OR) {
        const facilityIds = where.OR.map((o) =>
          typeof o.facilityId === "string"
            ? o.facilityId
            : ((o.contractFacilities as { some: { facilityId: string } }).some.facilityId),
        )
        if (!facilityIds.some((f) => ownedBy(f))) return null
      }
      return { ...state.contract }
    },
    findFirstOrThrow: async (args: { where: { id: string; OR?: Row[] } }) => {
      const found = await contract.findUnique(args)
      if (!found) throw new Error("not found")
      return found
    },
    findUniqueOrThrow: async ({ where }: { where: { id: string } }) => {
      if (!state.contract || state.contract.id !== where.id) throw new Error("not found")
      return { ...state.contract }
    },
    findMany: async (args?: { where?: Row }) => {
      if (!state.contract) return []
      const idCond = args?.where?.id as { in?: string[] } | undefined
      if (idCond?.in && !idCond.in.includes(String(state.contract.id))) return []
      return [{ ...state.contract }]
    },
    update: async ({ data }: { data: Row }) => {
      const next: Row = { ...state.contract }
      for (const [k, v] of Object.entries(data)) {
        if (k === "vendor" || k === "productCategory") continue
        next[k] = v
      }
      state.contract = next
      return { ...next }
    },
  }
  const contractFacility = {
    deleteMany: async () => {
      if (state.contract) state.contract = { ...state.contract, contractFacilities: [] }
      return { count: 1 }
    },
    createMany: async ({ data }: { data: { facilityId: string }[] }) => {
      if (state.contract) {
        state.contract = {
          ...state.contract,
          contractFacilities: [
            ...(state.contract.contractFacilities as { facilityId: string }[]),
            ...data.map((d) => ({ facilityId: d.facilityId })),
          ],
        }
      }
      return { count: data.length }
    },
  }
  const tx = {
    $executeRaw: async () => 0,
    rebate,
    contract,
    contractFacility,
    contractProductCategory: { deleteMany: async () => ({ count: 0 }), createMany: async () => ({ count: 0 }) },
    contractAmortizationSchedule: { deleteMany: async () => ({ count: 0 }) },
  }
  const prisma = {
    ...tx,
    $transaction: async (fn: (t: typeof tx) => unknown) => fn(tx),
    contractPricing: { count: async () => 0, findMany: async () => [] },
    categoryMapping: { findMany: async () => [] },
    cOGRecord: {
      findMany: async ({ where }: { where: Row }) => state.cog.filter((r) => matches(r, where)),
      groupBy: async () => [],
    },
  }
  return { state, prisma }
})

vi.mock("@/lib/db", () => ({ prisma: h.prisma }))
vi.mock("@/lib/actions/auth", () => ({
  requireFacility: vi.fn(async () => ({
    facility: { id: "f-1", healthSystemId: null },
    user: { id: "u-1" },
  })),
}))
vi.mock("@/lib/actions/auth-permissions", () => ({
  requireCanMutate: vi.fn(async () => undefined),
}))
vi.mock("@/lib/contracts/health-system-facilities", () => ({
  assertFacilitiesInHealthSystem: vi.fn(async () => undefined),
  assertFacilitiesLinkableByCaller: vi.fn(async () => undefined),
}))
vi.mock("@/lib/audit", () => ({ logAudit: vi.fn(async () => undefined) }))
vi.mock("@/lib/cog/vendor-cog-recompute", () => ({
  rematchVendorCogForVendors: vi.fn(async () => []),
}))
vi.mock("@/lib/cog/recompute", () => ({
  recomputeMatchStatusesForVendor: vi.fn(async () => ({ updated: 0, changedContractIds: [] })),
}))
vi.mock("@/lib/contracts/refresh-metrics-for-vendor", () => ({
  refreshContractMetricsForVendor: vi.fn(async () => ({
    refreshed: 0,
    changed: 0,
    errored: 0,
    changedContractIds: [],
    failures: [],
  })),
  recomputeShortfallLedgersForContracts: vi.fn(async () => []),
}))
vi.mock("@/lib/case-costing/recompute-supply", () => ({
  recomputeCaseSupplyContractStatus: vi.fn(async () => undefined),
}))
vi.mock("@/lib/actions/analytics/_cache", () => ({
  invalidateContractAnalytics: vi.fn(async () => undefined),
  invalidateFacilityAnalytics: vi.fn(async () => undefined),
  invalidateFacilitiesAnalytics: vi.fn(async () => undefined),
  invalidateVendorAnalytics: vi.fn(async () => undefined),
}))
vi.mock("@/lib/serialize", () => ({ serialize: <T,>(v: T) => v }))
vi.mock("next/cache", () => import("@/tests/setup/next-cache-mock"))

import * as engine from "@/lib/contracts/recompute/accrual-engine"
import {
  accrualRecomputeWarnings,
  recomputeAccrualsAfterCogChange,
} from "@/lib/contracts/recompute/after-cog-change"
import { updateContract } from "@/lib/actions/contracts/update"
import { recomputeMatchStatusesForVendor } from "@/lib/cog/recompute"
import { refreshContractMetricsForVendor } from "@/lib/contracts/refresh-metrics-for-vendor"
import { requireFacility } from "@/lib/actions/auth"
import { refreshContractMetrics } from "@/lib/actions/contracts/refresh-metrics"
import { logAudit } from "@/lib/audit"
import { getAccrualTimeline } from "@/lib/actions/contracts/accrual"

function baseContract(): Row {
  return {
    id: "c-1",
    name: "Two-facility spend",
    vendorId: "v-1",
    additionalVendorIds: [],
    facilityId: "f-1",
    contractFacilities: [],
    contractCategories: [],
    contractType: "usage",
    status: "active",
    productCategoryId: null,
    complianceRate: null,
    currentMarketShare: null,
    marketShareCommitment: null,
    marketShareCommitmentByCategory: null,
    amortizationShape: "symmetrical",
    effectiveDate: new Date("2025-01-01T00:00:00Z"),
    expirationDate: new Date("2025-12-31T00:00:00Z"),
    capitalLineItems: [],
    productCategory: null,
    terms: [
      {
        id: "t-spend",
        termName: "Spend",
        termType: "spend_rebate",
        appliesTo: "all_products",
        categories: [],
        cptCodes: [],
        rebateMethod: "cumulative",
        evaluationPeriod: "annual",
        effectiveStart: null,
        effectiveEnd: null,
        spendBaseline: null,
        baselineType: null,
        growthOnly: false,
        tiers: [
          {
            tierNumber: 1,
            tierName: null,
            spendMin: 0,
            spendMax: null,
            rebateValue: 0.04,
            rebateType: "percent_of_spend",
          },
        ],
      },
    ],
  }
}

const cog = (facilityId: string, day: string, extendedPrice: number): Row => ({
  facilityId,
  vendorId: "v-1",
  contractId: "c-1",
  matchStatus: "on_contract",
  transactionDate: new Date(`${day}T00:00:00Z`),
  extendedPrice,
  quantity: 1,
  category: null,
  vendorItemNo: "SKU-1",
})

const ledger = () =>
  h.state.rebates
    .map((r) => ({
      facilityId: r.facilityId,
      termId: r.termId,
      rebateEarned: Math.round(Number(r.rebateEarned) * 100) / 100,
      payPeriodStart: (r.payPeriodStart as Date).toISOString(),
      payPeriodEnd: (r.payPeriodEnd as Date).toISOString(),
    }))
    .sort((a, b) => a.payPeriodStart.localeCompare(b.payPeriodStart))

beforeEach(() => {
  vi.clearAllMocks()
  h.state.contract = baseContract()
  h.state.cog = [cog("f-1", "2025-03-10", 100_000), cog("f-2", "2025-05-10", 40_000)]
  h.state.rebates = []
})

describe("multi-facility contracts keep one canonical ledger", () => {
  it("saving a two-facility contract via update keeps the same ledger as a normal recompute", async () => {
    h.state.contract = { ...baseContract(), contractFacilities: [{ facilityId: "f-2" }] }
    await engine.recomputeAccrualForContractWithFacility("c-1", "f-1")
    const normal = ledger()
    expect(normal).toHaveLength(1)
    expect(normal[0].facilityId).toBe("f-1")
    expect(normal[0].rebateEarned).toBeCloseTo(0.04 * 140_000, 2)

    h.state.rebates = []
    h.state.contract = baseContract()
    const spy = vi.spyOn(engine, "recomputeAccrualForContractWithFacility")
    const result = await updateContract("c-1", { facilityIds: ["f-2"] })

    expect(h.state.contract?.contractFacilities).toEqual([{ facilityId: "f-2" }])
    expect(ledger()).toEqual(normal)
    expect(spy).toHaveBeenCalledTimes(1)
    expect(result.recomputeFailures).toEqual([])
    spy.mockRestore()
  })

  it("a recompute triggered from the secondary facility still writes the primary facility's ledger", async () => {
    h.state.contract = { ...baseContract(), contractFacilities: [{ facilityId: "f-2" }] }
    await engine.recomputeAccrualForContractWithFacility("c-1", "f-1")
    const fromPrimary = ledger()
    h.state.rebates = []
    await engine.recomputeAccrualForContractWithFacility("c-1", "f-2")
    expect(ledger()).toEqual(fromPrimary)
  })

  it("the cross-facility fan-out recomputes each contract once", async () => {
    h.state.contract = { ...baseContract(), contractFacilities: [{ facilityId: "f-2" }] }
    const spy = vi.spyOn(engine, "recomputeAccrualForContractWithFacility")
    const report = await recomputeAccrualsAfterCogChange(["f-1", "f-2"], ["v-1"], {
      includeContractIds: ["c-1"],
    })
    expect(spy).toHaveBeenCalledTimes(1)
    expect(report.recomputedContractIds).toEqual(["c-1"])
    expect(ledger()[0].rebateEarned).toBeCloseTo(0.04 * 140_000, 2)
    spy.mockRestore()
  })
})

const asFacility = (facilityId: string) => {
  vi.mocked(requireFacility).mockResolvedValue({
    facility: { id: facilityId, healthSystemId: null },
    user: { id: "u-1" },
  } as unknown as Awaited<ReturnType<typeof requireFacility>>)
}

const twoFacilityContract = (tiers: Row[]): Row => {
  const base = baseContract()
  const [term] = base.terms as Row[]
  return {
    ...base,
    contractFacilities: [{ facilityId: "f-2" }],
    productCategory: { name: "Spine" },
    terms: [{ ...term, tiers }],
  }
}

const spendTiers: Row[] = [
  { tierNumber: 1, tierName: null, spendMin: 0, spendMax: null, rebateValue: 0.01, rebateType: "percent_of_spend" },
  { tierNumber: 2, tierName: null, spendMin: 120_000, spendMax: null, rebateValue: 0.05, rebateType: "percent_of_spend" },
]

describe("multi-facility contracts read matched COG from every participating facility", () => {
  it("reaches the higher tier only when the secondary facility's spend is counted", async () => {
    h.state.contract = { ...twoFacilityContract(spendTiers), contractFacilities: [] }
    await engine.recomputeAccrualForContractWithFacility("c-1", "f-1")
    const primaryOnly = ledger()
    expect(primaryOnly).toHaveLength(1)
    expect(primaryOnly[0].rebateEarned).toBeCloseTo(0.01 * 100_000, 2)

    h.state.rebates = []
    h.state.contract = twoFacilityContract(spendTiers)
    await engine.recomputeAccrualForContractWithFacility("c-1", "f-1")
    const both = ledger()
    expect(both).toHaveLength(1)
    expect(both[0].rebateEarned).toBeCloseTo(0.05 * 140_000, 2)
  })

  it("saving from either facility yields an identical ledger and identical persisted metrics", async () => {
    h.state.cog = [
      { ...cog("f-1", "2025-03-10", 100_000), category: "Spine" },
      { ...cog("f-2", "2025-05-10", 40_000), category: "Spine" },
      { ...cog("f-2", "2025-06-10", 20_000), category: "Spine", contractId: null, matchStatus: "off_contract_item" },
      { ...cog("f-2", "2025-06-12", 40_000), category: "Spine", vendorId: "v-other", contractId: null, matchStatus: "off_contract_item" },
    ]
    const now = new Date()
    for (const r of h.state.cog) r.transactionDate = new Date(now.getTime() - 30 * 24 * 3600 * 1000)
    const run = async (facilityId: string) => {
      h.state.rebates = []
      h.state.contract = {
        ...twoFacilityContract(spendTiers),
        effectiveDate: new Date(now.getTime() - 365 * 24 * 3600 * 1000),
        expirationDate: new Date(now.getTime() + 365 * 24 * 3600 * 1000),
      }
      asFacility(facilityId)
      await refreshContractMetrics("c-1")
      await engine.recomputeAccrualForContractWithFacility("c-1", facilityId)
      return {
        ledger: ledger(),
        complianceRate: h.state.contract?.complianceRate,
        currentMarketShare: h.state.contract?.currentMarketShare,
      }
    }
    const fromPrimary = await run("f-1")
    const fromSecondary = await run("f-2")
    expect(fromPrimary.complianceRate).toBeCloseTo(66.7, 1)
    expect(fromPrimary.currentMarketShare).toBeCloseTo(80, 1)
    expect(fromSecondary).toEqual(fromPrimary)
    expect(fromPrimary.ledger.reduce((sum, r) => sum + r.rebateEarned, 0)).toBeCloseTo(
      0.05 * 140_000,
      2,
    )
  })

  it("the secondary facility user's timeline equals the primary's, and both report the contract-wide earned total", async () => {
    h.state.contract = twoFacilityContract(spendTiers)
    await engine.recomputeAccrualForContractWithFacility("c-1", "f-1")
    asFacility("f-1")
    const primary = await getAccrualTimeline("c-1")
    asFacility("f-2")
    const secondary = await getAccrualTimeline("c-1")
    expect(secondary).toEqual(primary)
    expect(primary.totals.earned).toBeCloseTo(0.05 * 140_000, 2)
    const monthRows = primary.rows.filter((r) => !("isPeriodSubtotal" in r && r.isPeriodSubtotal))
    expect(monthRows.reduce((sum, r) => sum + Number(r.spend), 0)).toBeCloseTo(140_000, 2)
  })
})

describe("updateContract only fans out when an accrual-relevant field changed", () => {
  it("a rename or notes edit re-matches nothing and recomputes nothing", async () => {
    const spy = vi.spyOn(engine, "recomputeAccrualForContractWithFacility")
    await updateContract("c-1", { name: "Renamed", notes: "just a note" })
    expect(recomputeMatchStatusesForVendor).not.toHaveBeenCalled()
    expect(spy).not.toHaveBeenCalled()
    spy.mockRestore()
  })

  it("re-sending the stored compliance rate and market share writes neither and recomputes nothing", async () => {
    h.state.contract = { ...baseContract(), complianceRate: 66.7, currentMarketShare: 12.5 }
    const spy = vi.spyOn(engine, "recomputeAccrualForContractWithFacility")
    await updateContract("c-1", {
      name: "Renamed",
      complianceRate: 66.7,
      currentMarketShare: 12.5,
    })
    expect(recomputeMatchStatusesForVendor).not.toHaveBeenCalled()
    expect(spy).not.toHaveBeenCalled()
    expect(h.state.contract?.complianceRate).toBe(66.7)
    const audit = vi.mocked(logAudit).mock.calls.at(-1)?.[0] as
      | { metadata?: { updatedFields?: string[] } }
      | undefined
    expect(audit?.metadata?.updatedFields).toEqual(["name"])
    spy.mockRestore()
  })

  it("an expiration change re-matches and recomputes", async () => {
    const spy = vi.spyOn(engine, "recomputeAccrualForContractWithFacility")
    await updateContract("c-1", { expirationDate: "2025-10-31" })
    expect(recomputeMatchStatusesForVendor).toHaveBeenCalled()
    expect(spy).toHaveBeenCalledTimes(1)
    spy.mockRestore()
  })
})

describe("recomputeAccrualsAfterCogChange reports failures instead of swallowing them", () => {
  it("returns the failed contract and step without throwing", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {})
    const spy = vi
      .spyOn(engine, "recomputeAccrualForContractWithFacility")
      .mockRejectedValueOnce(new Error("lock timeout"))
    const report = await recomputeAccrualsAfterCogChange("f-1", ["v-1"])
    expect(report.failures).toEqual([
      { step: "accrual-recompute", reason: "Failed. Details are in the server log.", contractId: "c-1" },
    ])
    expect(report.recomputedContractIds).toEqual([])
    spy.mockRestore()
    errorSpy.mockRestore()
  })

  it("updateContract surfaces the failure as a non-fatal warning", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {})
    const spy = vi
      .spyOn(engine, "recomputeAccrualForContractWithFacility")
      .mockRejectedValueOnce(new Error("lock timeout"))
    const result = await updateContract("c-1", { status: "expired" })
    expect(result.recomputeFailures).toEqual([
      { step: "accrual-recompute (c-1)", reason: "Failed. Details are in the server log." },
    ])
    expect(result.status).toBe("expired")
    spy.mockRestore()
    errorSpy.mockRestore()
  })
})

describe("a metrics refresh that changes a sibling contract recomputes it too", () => {
  it("adds the contract whose persisted metrics changed to the targeted recompute", async () => {
    vi.mocked(refreshContractMetricsForVendor).mockResolvedValueOnce({
      refreshed: 2,
      changed: 1,
      errored: 0,
      changedContractIds: ["c-1"],
      failures: [],
    })
    const spy = vi.spyOn(engine, "recomputeAccrualForContractWithFacility")
    const report = await recomputeAccrualsAfterCogChange("f-1", ["v-1"], {
      onlyContractIds: ["c-flipped"],
    })
    expect(spy).toHaveBeenCalledWith("c-1", "f-1")
    expect(report.recomputedContractIds).toEqual(["c-1"])
    spy.mockRestore()
  })

  it("leaves a sibling alone when its metrics did not change", async () => {
    const spy = vi.spyOn(engine, "recomputeAccrualForContractWithFacility")
    const report = await recomputeAccrualsAfterCogChange("f-1", ["v-1"], {
      onlyContractIds: ["c-flipped"],
    })
    expect(spy).not.toHaveBeenCalled()
    expect(report.recomputedContractIds).toEqual([])
    spy.mockRestore()
  })

  it("reports per-contract metric refresh failures instead of dropping them", async () => {
    vi.mocked(refreshContractMetricsForVendor).mockResolvedValueOnce({
      refreshed: 0,
      changed: 0,
      errored: 1,
      changedContractIds: [],
      failures: [{ step: "refresh-metrics", reason: "deadlock", contractId: "c-1" }],
    })
    const report = await recomputeAccrualsAfterCogChange("f-1", ["v-1"], {
      onlyContractIds: [],
    })
    expect(report.failures).toEqual([
      { step: "refresh-metrics (vendor v-1)", reason: "deadlock", contractId: "c-1" },
    ])
    expect(accrualRecomputeWarnings(report)).toEqual([
      { step: "refresh-metrics (vendor v-1) (c-1)", reason: "deadlock" },
    ])
  })
})
