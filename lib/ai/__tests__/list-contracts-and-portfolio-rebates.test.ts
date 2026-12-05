import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"

type Row = Record<string, unknown>

const state = vi.hoisted(() => ({
  contracts: [] as Row[],
  rebates: [] as Row[],
  fail: false,
}))

vi.mock("@/lib/db", async () => {
  const { matchesWhere } = await import("@/tests/helpers/match-where")
  const byExpiration = (a: Row, b: Row) =>
    (a.expirationDate as Date).getTime() - (b.expirationDate as Date).getTime() ||
    String(a.id).localeCompare(String(b.id))
  return {
    prisma: {
      contract: {
        count: vi.fn(async (args: { where?: Row }) => {
          if (state.fail) throw new Error("db down")
          return state.contracts.filter((c) => matchesWhere(c, args.where)).length
        }),
        findMany: vi.fn(async (args: { where?: Row; take?: number }) => {
          if (state.fail) throw new Error("db down")
          const rows = state.contracts.filter((c) => matchesWhere(c, args.where)).sort(byExpiration)
          return args.take === undefined ? rows : rows.slice(0, args.take)
        }),
      },
      rebate: {
        findMany: vi.fn(async (args: { where?: Row }) =>
          state.rebates.filter((r) => matchesWhere(r, args.where)),
        ),
      },
    },
  }
})

import { prisma } from "@/lib/db"
import { buildFacilityChatTools, buildVendorChatTools } from "@/lib/ai/tools"
import { AI_CONTRACT_LIST_LIMIT } from "@/lib/ai/contract-list"
import type {
  AiContractList,
  FacilityAiContractListRow,
  VendorAiContractListRow,
} from "@/lib/ai/contract-list"
import type { VendorAiRebateTotals } from "@/lib/ai/vendor-rebate-totals"
import { EVERGREEN_DATE } from "@/lib/contracts/evergreen"

const REF = new Date("2026-12-05T12:00:00.000Z")

function day(iso: string): Date {
  return new Date(`${iso}T00:00:00.000Z`)
}

function contract(id: string, over: Row): Row {
  return {
    id,
    name: `Contract ${id}`,
    contractNumber: null,
    status: "active",
    contractType: "usage",
    tieInCapitalContractId: null,
    effectiveDate: day("2024-01-01"),
    expirationDate: day("2028-06-30"),
    facilityId: "fac-1",
    contractFacilities: [],
    vendorId: "v-1",
    additionalVendorIds: [],
    vendorDivisionId: null,
    vendor: { name: "Vendor One" },
    facility: { name: "Lighthouse Surgical Center" },
    ...over,
  }
}

function fixture(): Row[] {
  return [
    contract("c-expiring", { expirationDate: day("2027-01-04"), vendorDivisionId: "d-a" }),
    contract("c-active", {}),
    contract("c-participant", {
      facilityId: "fac-2",
      facility: { name: "Other Hospital" },
      contractFacilities: [{ facilityId: "fac-1" }],
      expirationDate: day("2027-02-15"),
    }),
    contract("c-lapsed", { expirationDate: day("2026-10-01"), vendorDivisionId: "d-b" }),
    contract("c-other-fac", {
      facilityId: "fac-2",
      facility: { name: "Other Hospital" },
      vendorId: "v-2",
      vendor: { name: "Vendor Two" },
      expirationDate: day("2027-01-01"),
    }),
    contract("c-secondary", {
      vendorId: "v-2",
      vendor: { name: "Vendor Two" },
      additionalVendorIds: ["v-1"],
      expirationDate: day("2027-01-10"),
    }),
    contract("c-draft", { status: "draft", expirationDate: day("2029-01-01") }),
    contract("c-evergreen", { expirationDate: EVERGREEN_DATE }),
  ]
}

type Exec<T> = { execute: (a: Record<string, unknown>, o: Record<string, unknown>) => Promise<T> }

async function run<T>(t: unknown, args: Record<string, unknown>): Promise<T> {
  return (t as Exec<T>).execute(args, { toolCallId: "t", messages: [] })
}

function facilityList(args: Record<string, unknown>) {
  return run<AiContractList<FacilityAiContractListRow>>(
    buildFacilityChatTools({ facilityId: "fac-1", userId: "u1" }).listContracts,
    { status: null, expiringWithinDays: null, ...args },
  )
}

function vendorList(divisionIds: string[] | undefined, args: Record<string, unknown> = {}) {
  return run<AiContractList<VendorAiContractListRow>>(
    buildVendorChatTools({ vendorId: "v-1", userId: "u1", divisionIds }).listContracts,
    { status: null, expiringWithinDays: null, ...args },
  )
}

function ids(list: { contracts: { contractId: string }[] }): string[] {
  return list.contracts.map((c) => c.contractId)
}

beforeEach(() => {
  vi.clearAllMocks()
  state.contracts = fixture()
  state.rebates = []
  state.fail = false
  vi.useFakeTimers({ toFake: ["Date"] })
  vi.setSystemTime(REF)
})

afterEach(() => {
  vi.useRealTimers()
})

describe("facility listContracts", () => {
  it("lists contracts the facility owns or participates in, never another facility's", async () => {
    const list = await facilityList({})
    expect(ids(list)).toEqual([
      "c-expiring",
      "c-secondary",
      "c-participant",
      "c-active",
      "c-evergreen",
      "c-lapsed",
      "c-draft",
    ])
    expect(ids(list)).not.toContain("c-other-fac")
    expect(list.totalMatching).toBe(7)
    expect(list.truncated).toBe(false)
  })

  it("reports the lifecycle status from the dates, not the stored status", async () => {
    const list = await facilityList({})
    const byId = new Map(list.contracts.map((c) => [c.contractId, c]))
    expect(byId.get("c-lapsed")).toMatchObject({ status: "expired", daysLeft: -65 })
    expect(byId.get("c-expiring")).toMatchObject({
      status: "expiring",
      daysLeft: 30,
      expirationDate: "2027-01-04",
      vendor: "Vendor One",
    })
    expect(byId.get("c-active")).toMatchObject({ status: "active" })
    expect(byId.get("c-evergreen")).toMatchObject({
      status: "active",
      evergreen: true,
      expirationDate: null,
      daysLeft: null,
    })
  })

  it("filters on the effective status", async () => {
    expect(ids(await facilityList({ status: "active" }))).toEqual(["c-active", "c-evergreen"])
    expect(ids(await facilityList({ status: "expired" }))).toEqual(["c-lapsed"])
    expect(ids(await facilityList({ status: "expiring" }))).toEqual([
      "c-expiring",
      "c-secondary",
      "c-participant",
    ])
    expect(ids(await facilityList({ status: "draft" }))).toEqual(["c-draft"])
  })

  it("lists in-force contracts expiring within the requested days", async () => {
    const within90 = await facilityList({ expiringWithinDays: 90 })
    expect(ids(within90)).toEqual(["c-expiring", "c-secondary", "c-participant"])
    expect(within90.contracts.every((c) => c.daysLeft !== null && c.daysLeft <= 90)).toBe(true)
    expect(ids(await facilityList({ expiringWithinDays: 31 }))).toEqual(["c-expiring"])
    expect(ids(await facilityList({ expiringWithinDays: 0 }))).toEqual([])
  })

  it("caps the rows and reports the full count", async () => {
    state.contracts = Array.from({ length: AI_CONTRACT_LIST_LIMIT + 10 }, (_, i) =>
      contract(`c-${String(i).padStart(3, "0")}`, {}),
    )
    const list = await facilityList({})
    expect(list.returned).toBe(AI_CONTRACT_LIST_LIMIT)
    expect(list.totalMatching).toBe(AI_CONTRACT_LIST_LIMIT + 10)
    expect(list.truncated).toBe(true)
    const findMany = vi.mocked(prisma.contract.findMany).mock.calls[0]![0] as { take?: number }
    expect(findMany.take).toBe(AI_CONTRACT_LIST_LIMIT)
  })

  it("puts in-force contracts first when the list is truncated", async () => {
    state.contracts = [
      ...Array.from({ length: AI_CONTRACT_LIST_LIMIT + 5 }, (_, i) =>
        contract(`c-old-${String(i).padStart(3, "0")}`, { status: "expired", expirationDate: day("2020-01-01") }),
      ),
      contract("c-live", { expirationDate: day("2027-08-01") }),
    ]
    const list = await facilityList({})
    expect(list.contracts[0]).toMatchObject({ contractId: "c-live", status: "active" })
    expect(list.returned).toBe(AI_CONTRACT_LIST_LIMIT)
    expect(list.totalMatching).toBe(AI_CONTRACT_LIST_LIMIT + 6)
    expect(list.truncated).toBe(true)
  })

  it("logs a tagged error with the facility and returns a safe message", async () => {
    state.fail = true
    const spy = vi.spyOn(console, "error").mockImplementation(() => {})
    const result = await facilityList({})
    expect(result).toEqual({
      error: "listContracts could not load this data. Try again, or open the page in the app.",
    })
    expect(spy).toHaveBeenCalledWith("[ai-tool:listContracts]", expect.any(Error), {
      facilityId: "fac-1",
      contractId: null,
    })
    spy.mockRestore()
  })
})

describe("vendor listContracts", () => {
  it("lists only contracts where the vendor is primary, never grouped-secondary or other vendors'", async () => {
    const list = await vendorList(undefined)
    expect(ids(list)).toEqual(["c-expiring", "c-participant", "c-active", "c-evergreen", "c-lapsed", "c-draft"])
    expect(ids(list)).not.toContain("c-secondary")
    expect(ids(list)).not.toContain("c-other-fac")
    expect(list.contracts.find((c) => c.contractId === "c-participant")).toMatchObject({
      facility: "Other Hospital",
    })
  })

  it("restricts a division member to their divisions plus undivisioned contracts", async () => {
    expect(ids(await vendorList(["d-a"]))).toEqual([
      "c-expiring",
      "c-participant",
      "c-active",
      "c-evergreen",
      "c-draft",
    ])
    expect(ids(await vendorList(["d-b"]))).not.toContain("c-expiring")
    expect(ids(await vendorList([]))).toEqual(["c-participant", "c-active", "c-evergreen", "c-draft"])
  })

  it("answers the expiring-within question on the primary scope", async () => {
    const list = await vendorList(["d-a"], { expiringWithinDays: 90 })
    expect(ids(list)).toEqual(["c-expiring", "c-participant"])
    expect(list.contracts[0]).toMatchObject({ status: "expiring", daysLeft: 30 })
  })

  it("logs a tagged error with the vendor", async () => {
    state.fail = true
    const spy = vi.spyOn(console, "error").mockImplementation(() => {})
    const result = await vendorList(undefined)
    expect(result).toHaveProperty("error")
    expect(spy).toHaveBeenCalledWith("[ai-tool:listContracts]", expect.any(Error), {
      vendorId: "v-1",
      contractId: null,
    })
    spy.mockRestore()
  })
})

function rebate(id: string, contractId: string, over: Row): Row {
  const c = state.contracts.find((x) => x.id === contractId)!
  return {
    id,
    contractId,
    payPeriodEnd: day("2026-06-30"),
    rebateEarned: 0,
    collectionDate: null,
    rebateCollected: 0,
    contract: c,
    ...over,
  }
}

function seedRebates() {
  state.rebates = [
    rebate("r-1", "c-expiring", { rebateEarned: 10_000, collectionDate: day("2026-08-01"), rebateCollected: 4_000 }),
    rebate("r-2", "c-active", { payPeriodEnd: day("2025-06-30"), rebateEarned: 7_000, collectionDate: day("2026-02-01"), rebateCollected: 7_000 }),
    rebate("r-3", "c-active", { payPeriodEnd: day("2027-03-31"), rebateEarned: 2_500 }),
    rebate("r-4", "c-lapsed", { rebateEarned: 900 }),
    rebate("r-5", "c-secondary", { rebateEarned: 50_000 }),
    rebate("r-6", "c-other-fac", { rebateEarned: 80_000 }),
  ]
}

function vendorTotals(divisionIds: string[] | undefined, window: "ytd" | "lifetime" | null) {
  return run<VendorAiRebateTotals>(
    buildVendorChatTools({ vendorId: "v-1", userId: "u1", divisionIds }).getPortfolioRebateTotals,
    { window },
  )
}

describe("vendor getPortfolioRebateTotals", () => {
  it("sums ledger rows on primary-owned contracts only, with collected on earned and outstanding", async () => {
    seedRebates()
    const t = await vendorTotals(undefined, null)
    expect(t.window).toBe("both")
    expect(t.yearToDate).toMatchObject({ earned: 10_900, collectedOnEarned: 4_000, outstanding: 6_900, cashReceived: 11_000 })
    expect(t.lifetime).toMatchObject({ earned: 17_900, collectedOnEarned: 11_000, outstanding: 6_900, cashReceived: 11_000 })
    expect(t.contracts.map((c) => c.contractId)).toEqual(["c-expiring", "c-lapsed", "c-active"])
    expect(t.contracts.map((c) => c.contractId)).not.toContain("c-secondary")
    expect(t.contracts.map((c) => c.contractId)).not.toContain("c-other-fac")
    expect(t.basis).toMatch(/collected on earned/i)
    expect(t.capitalSplitNote).toMatch(/Capital paydown/)
  })

  it("leaves out another division's contracts", async () => {
    seedRebates()
    const t = await vendorTotals(["d-a"], "lifetime")
    expect(t.window).toBe("lifetime")
    expect(t.yearToDate).toBeUndefined()
    expect(t.lifetime).toMatchObject({ earned: 17_000 })
    expect(t.contracts.map((c) => c.contractId)).toEqual(["c-expiring", "c-active"])
    const none = await vendorTotals([], "ytd")
    expect(none.lifetime).toBeUndefined()
    expect(none.yearToDate).toMatchObject({ earned: 0 })
  })
})

describe("facility getRebateTotals window", () => {
  it("accepts a window argument and only reads the facility's own rebate rows", async () => {
    const t = await run<{ window: string; yearToDate?: unknown; lifetime?: unknown }>(
      buildFacilityChatTools({ facilityId: "fac-1", userId: "u1" }).getRebateTotals,
      { window: "ytd" },
    )
    expect(t.window).toBe("ytd")
    expect(t.lifetime).toBeUndefined()
    const where = vi.mocked(prisma.rebate.findMany).mock.calls[0]![0] as { where: Row }
    expect(where.where).toMatchObject({ facilityId: "fac-1" })
  })
})
