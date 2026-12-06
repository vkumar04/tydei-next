import { describe, it, expect, vi, beforeEach } from "vitest"

type Row = Record<string, unknown>

function matches(row: Row, where: unknown): boolean {
  if (where === null || typeof where !== "object") return true
  return Object.entries(where as Row).every(([key, cond]) => {
    if (key === "AND") return (cond as unknown[]).every((w) => matches(row, w))
    if (key === "OR") return (cond as unknown[]).some((w) => matches(row, w))
    if (key === "NOT") return !matches(row, cond)
    const value = row[key]
    if (cond !== null && typeof cond === "object" && !(cond instanceof Date)) {
      const op = cond as Row
      if ("in" in op) return (op.in as unknown[]).includes(value)
      if ("not" in op) return value !== op.not
      return true
    }
    return value === cond
  })
}

const state = vi.hoisted(() => ({
  caller: { vendorId: "v-a", divisionIds: undefined as string[] | undefined },
}))

const capitalA = {
  id: "cap-a",
  name: "Vendor A Capital",
  contractNumber: "A-CAP",
  contractType: "capital",
  facilityId: "fac-1",
  vendorId: "v-a",
  vendorDivisionId: null,
  additionalVendorIds: [] as string[],
  tieInCapitalContractId: null,
  effectiveDate: new Date("2026-01-01T00:00:00Z"),
  expirationDate: new Date("2030-12-31T00:00:00Z"),
  status: "active",
  totalValue: 100_000,
  vendor: { id: "v-a", name: "Vendor A" },
  facility: { name: "Facility One" },
  contractFacilities: [] as { facilityId: string }[],
  terms: [] as unknown[],
  periods: [] as unknown[],
  rebates: [] as Row[],
  capitalLineItems: [
    {
      id: "li-1",
      contractId: "cap-a",
      description: "Robot",
      itemNumber: null,
      serialNumber: null,
      contractTotal: 100_000,
      initialSales: 0,
      interestRate: 0,
      termMonths: 60,
      paymentType: "fixed",
      paymentCadence: "monthly",
    },
  ],
  payments: [] as Row[],
  creditEntries: [] as Row[],
}

const sibling = (id: string, vendorId: string, vendorDivisionId: string | null) => ({
  id,
  contractType: "tie_in",
  facilityId: "fac-1",
  vendorId,
  vendorDivisionId,
  additionalVendorIds: [] as string[],
  tieInCapitalContractId: "cap-a",
})

const CONTRACTS: Row[] = [
  capitalA,
  sibling("tie-a-own", "v-a", null),
  sibling("tie-a-div2", "v-a", "div-2"),
  sibling("tie-b", "v-b", null),
]

const REBATES = [
  { id: "r-tie-a-own", contractId: "tie-a-own", rebateCollected: 1_000, collectionDate: new Date("2026-03-01T00:00:00Z") },
  { id: "r-tie-a-div2", contractId: "tie-a-div2", rebateCollected: 4_000, collectionDate: new Date("2026-03-01T00:00:00Z") },
  { id: "r-tie-b", contractId: "tie-b", rebateCollected: 20_000, collectionDate: new Date("2026-03-01T00:00:00Z") },
]

vi.mock("@/lib/divisions/caller-divisions", () => ({
  requireVendorDivisionScope: vi.fn(async () => ({
    vendor: { id: state.caller.vendorId, name: "Caller" },
    user: { id: "u-1" },
    divisionIds: state.caller.divisionIds,
  })),
}))

vi.mock("@/lib/db", () => ({
  prisma: {
    contract: {
      count: vi.fn(async () => 0),
      findMany: vi.fn(async ({ where }: { where: unknown }) =>
        CONTRACTS.filter((c) => c.contractType === "capital" && matches(c, where)),
      ),
      findFirst: vi.fn(async ({ where }: { where: unknown }) =>
        CONTRACTS.find((c) => matches(c, where)) ?? null,
      ),
    },
    rebate: {
      findMany: vi.fn(async ({ where }: { where: { contract: unknown } }) =>
        REBATES.filter((r) => {
          const contract = CONTRACTS.find((c) => c.id === r.contractId)
          return contract !== undefined && matches(contract, where.contract)
        }).map((r) => ({
          id: r.id,
          collectionDate: r.collectionDate,
          rebateCollected: r.rebateCollected,
          rebateEarned: r.rebateCollected,
          payPeriodEnd: r.collectionDate,
          contract: CONTRACTS.find((c) => c.id === r.contractId),
        })),
      ),
    },
    cOGRecord: {
      findMany: vi.fn(async () => []),
      aggregate: vi.fn(async () => ({ _sum: { extendedPrice: 0 } })),
    },
    contractPeriod: {
      aggregate: vi.fn(async () => ({ _sum: { totalSpend: 0 } })),
    },
  },
}))

vi.mock("@/lib/serialize", () => ({ serialize: <T,>(x: T): T => x }))

import { getVendorReportData } from "@/lib/actions/vendor-reports/report-data"
import { getVendorContractCapitalSchedule } from "@/lib/actions/contracts/tie-in"

const reportPaidToDate = async () => {
  const data = await getVendorReportData({
    reportType: "capital",
    dateFrom: "2026-01-01",
    dateTo: "2026-12-31",
  })
  return data.contracts.find((c) => c.id === "cap-a")?.capitalPaidToDate ?? null
}

beforeEach(() => {
  state.caller = { vendorId: "v-a", divisionIds: undefined }
})

describe("capital contract sibling rebates on vendor surfaces", () => {
  it("never counts another vendor's tie-in rebates toward the capital paydown", async () => {
    expect(await reportPaidToDate()).toBe(5_000)
    const schedule = await getVendorContractCapitalSchedule("cap-a")
    expect(schedule.rebateAppliedToCapital).toBe(5_000)
  })

  it("counts only siblings in the caller's divisions plus undivisioned ones", async () => {
    state.caller = { vendorId: "v-a", divisionIds: ["div-1"] }
    expect(await reportPaidToDate()).toBe(1_000)
    const schedule = await getVendorContractCapitalSchedule("cap-a")
    expect(schedule.rebateAppliedToCapital).toBe(1_000)
  })

  it("gives the other vendor nothing on a capital contract it does not own", async () => {
    state.caller = { vendorId: "v-b", divisionIds: undefined }
    expect(await reportPaidToDate()).toBeNull()
    const schedule = await getVendorContractCapitalSchedule("cap-a")
    expect(schedule.hasSchedule).toBe(false)
    expect(schedule.rebateAppliedToCapital).toBe(0)
  })
})
