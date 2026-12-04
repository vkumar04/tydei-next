import { describe, it, expect, vi, beforeEach } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"

const state = vi.hoisted(() => ({
  scope: {
    kind: "facility",
    facilityId: "fac-1",
    cogScopeFacilityIds: ["fac-1"],
  } as Record<string, unknown>,
  projection: {
    projected: 0,
    headline: null as number | null,
    terms: [] as Array<Record<string, unknown>>,
  },
  projectionCalls: [] as unknown[][],
  windows: {} as Record<string, Record<string, unknown>>,
  windowCalls: [] as Array<Record<string, unknown>>,
}))

const { aggregateMock } = vi.hoisted(() => ({
  aggregateMock: vi.fn(async () => ({ _sum: { extendedPrice: 4_000_000 } })),
}))

vi.mock("@/lib/db", () => ({
  prisma: {
    contract: {
      findFirstOrThrow: vi.fn(async () => ({
        id: "c-1",
        vendorId: "v-1",
        facilityId: "fac-1",
        contractFacilities: [{ facilityId: "fac-2" }],
        terms: [
          { id: "t-1", termName: "Primary Term", minimumPurchaseCommitment: 200_000, tiers: [] },
          {
            id: "t-2",
            termName: "Equipment Contribution Schedule",
            minimumPurchaseCommitment: 200_000,
            tiers: [],
          },
          { id: "t-3", termName: "Carve-out", minimumPurchaseCommitment: null, tiers: [] },
        ],
      })),
    },
    cOGRecord: { aggregate: aggregateMock },
  },
}))
vi.mock("@/lib/actions/analytics/_scope", () => ({
  requireContractScope: vi.fn(async () => state.scope),
}))
vi.mock("@/lib/actions/analytics/_telemetry", () => ({
  withTelemetry: (_n: string, _m: unknown, fn: () => Promise<unknown>) => fn(),
}))
vi.mock("@/lib/contracts/open-period-projection", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/contracts/open-period-projection")>()
  return {
    ...actual,
    loadContractOpenPeriodProjection: vi.fn(async (...args: unknown[]) => {
      state.projectionCalls.push(args)
      return state.projection
    }),
    loadTermOpenWindowSpend: vi.fn(async (input: { term: { id: string } } & Record<string, unknown>) => {
      state.windowCalls.push(input)
      return (
        state.windows[input.term.id] ?? {
          qualifying: 0,
          paying: 0,
          quantity: 0,
          latestSpendDate: null,
          periodStart: null,
          periodEnd: null,
          coverage: 0,
          open: false,
        }
      )
    }),
  }
})
vi.mock("@/lib/contracts/cog-category-universe", () => ({
  facilityCogCategoryUniverse: vi.fn(async () => []),
}))
vi.mock("@/lib/contracts/accrual-spend-filter", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/contracts/accrual-spend-filter")>()),
  loadCarveOutSpendExclusion: vi.fn(async () => null),
}))

import { getTieInCompliance } from "@/lib/actions/analytics/tie-in-compliance"

const open = (termId: string, qualifyingSpend: number) => ({
  termId,
  periodStart: "2026-07-05",
  periodEnd: "2027-07-04",
  qualifyingSpend,
  payingSpend: qualifyingSpend,
  tierSpend: qualifyingSpend,
  share: 1,
  tierAchieved: 1,
  rebatePercent: 2,
  projected: qualifyingSpend * 0.02,
  latestSpendDate: null,
})

const window = (qualifying: number) => ({
  qualifying,
  paying: qualifying,
  quantity: 0,
  latestSpendDate: null,
  periodStart: "2026-07-05T00:00:00.000Z",
  periodEnd: "2027-07-04T00:00:00.000Z",
  coverage: 1,
  open: true,
})

describe("getTieInCompliance on contract-tagged open-window spend", () => {
  beforeEach(() => {
    state.projectionCalls = []
    state.windows = { "t-1": window(250_000), "t-2": window(50_000) }
    state.windowCalls = []
    state.scope = { kind: "facility", facilityId: "fac-1", cogScopeFacilityIds: ["fac-1"] }
    state.projection = {
      projected: 6_000,
      headline: 6_000,
      terms: [open("t-1", 900_000), open("t-2", 900_000)],
    }
  })

  it("never aggregates vendor-wide COG", async () => {
    await getTieInCompliance("c-1", "all_or_nothing")
    expect(aggregateMock).not.toHaveBeenCalled()
  })

  it("takes each member's spend from its own term's open window and the rebate from the projection", async () => {
    const r = await getTieInCompliance("c-1", "all_or_nothing")
    expect(r.members.map((m) => m.currentSpend)).toEqual([250_000, 50_000, 0])
    expect(r.members[0]!.metPct).toBe(100)
    expect(r.members[1]!.metPct).toBe(25)
    expect(r.members[2]!.metPct).toBe(100)
    expect(r.members[2]!.periodStart).toBeNull()
    expect(r.membersMet).toBe(2)
    expect(r.compliant).toBe(false)
    expect(r.overallCompliance).toBeCloseTo(0.75, 6)
    expect(r.projectedRebate).toBe(6_000)
  })

  it("reads every member on contract-tagged spend at the contract's facilities, never the projection's spend in scope", async () => {
    await getTieInCompliance("c-1", "all_or_nothing")
    expect(state.windowCalls.map((c) => (c.term as { id: string }).id)).toEqual(["t-1", "t-2", "t-3"])
    for (const call of state.windowCalls) {
      expect(call.spendBasis).toBe("contract")
      expect(call.callerFacilityId).toBe("fac-1")
      expect(call.facilityIds).toEqual(["fac-1", "fac-2"])
    }
  })

  it("reads a term without a spend ladder from its own open window", async () => {
    state.windows["t-3"] = {
      ...window(1234),
      periodEnd: "2027-01-04T00:00:00.000Z",
    }
    const r = await getTieInCompliance("c-1", "all_or_nothing")
    expect(r.members[2]).toMatchObject({
      currentSpend: 1234,
      periodStart: "2026-07-05T00:00:00.000Z",
    })
  })

  it("reports compliant only when every member reaches its minimum", async () => {
    state.windows = { "t-1": window(200_000), "t-2": window(250_000) }
    state.projection = { projected: 9_000, headline: 9_000, terms: [] }
    const r = await getTieInCompliance("c-1", "proportional")
    expect(r.compliant).toBe(true)
    expect(r.overallCompliance).toBe(1)
    expect(r.projectedRebate).toBe(9_000)
  })

  it("projects for a vendor without a caller facility", async () => {
    state.scope = {
      kind: "vendor",
      vendorId: "v-1",
      divisionIds: undefined,
      cogScopeFacilityIds: ["fac-1"],
    }
    await getTieInCompliance("c-1", "all_or_nothing")
    expect(state.projectionCalls[0]![1]).toBeNull()
    expect(state.windowCalls[0]!.facilityIds).toEqual(["fac-1", "fac-2"])
    expect(state.windowCalls[0]!.callerFacilityId).toBeNull()
    expect(state.windowCalls[0]!.spendBasis).toBe("contract")
  })

  it("does not read trailing-12-month or vendor-wide spend in source", () => {
    const src = readFileSync(
      join(import.meta.dirname, "..", "tie-in-compliance.ts"),
      "utf8",
    )
    expect(src).not.toContain("getTrailing12MonthWindow")
    expect(src).not.toContain("cOGRecord")
    expect(src).toContain("loadContractOpenPeriodProjection")
  })
})
