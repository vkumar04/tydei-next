import { describe, it, expect, vi, beforeEach } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import type { EarnedRateBasis } from "@/lib/contracts/contract-matched-spend"

type ContractRow = {
  id: string
  facilityId: string
  vendorId: string
  additionalVendorIds: string[]
  contractFacilities: { facilityId: string }[]
  terms: { appliesTo: string; categories: string[]; termType: string }[]
}

let contractRows: ContractRow[] = []
const findMany = vi.fn(async () => contractRows)
const loadRate = vi.fn()

vi.mock("@/lib/db", () => ({ prisma: { contract: { findMany: (...a: unknown[]) => findMany(...(a as [])) } } }))
vi.mock("@/lib/contracts/contract-earned-rate", () => ({
  loadContractsEarnedRateInWindow: (...a: unknown[]) => loadRate(...a),
}))

const { loadFacilityRebateYield, groupRebatesEarnedInWindow } = await import(
  "@/lib/dashboard/rebate-yield"
)
const { formatRebateYield, REBATE_YIELD_BASIS_NOTE, REBATE_YIELD_TOOLTIP } = await import(
  "@/lib/dashboard/rebate-yield-display"
)

const ASOF = new Date("2026-12-04T12:00:00Z")

function contract(id: string): ContractRow {
  return {
    id,
    facilityId: "fac-1",
    vendorId: `v-${id}`,
    additionalVendorIds: [],
    contractFacilities: [],
    terms: [{ appliesTo: "all_products", categories: [], termType: "spend_rebate" }],
  }
}

const rows = [
  { contractId: "c-1", payPeriodStart: "2026-01-01", payPeriodEnd: "2026-03-31", rebateEarned: 1_000 },
  { contractId: "c-1", payPeriodStart: "2025-10-01", payPeriodEnd: "2025-12-31", rebateEarned: 9_999 },
  { contractId: "c-2", payPeriodStart: "2026-04-01", payPeriodEnd: "2026-06-30", rebateEarned: 500 },
  { contractId: "c-3", payPeriodStart: "2026-12-01", payPeriodEnd: "2026-12-31", rebateEarned: 77 },
]

beforeEach(() => {
  findMany.mockClear()
  loadRate.mockReset()
  contractRows = [contract("c-1"), contract("c-2")]
})

describe("dashboard rebate yield", () => {
  it("keeps only the rows whose pay period ended inside the YTD window, grouped by contract", () => {
    const grouped = groupRebatesEarnedInWindow(rows, new Date(2026, 0, 1), ASOF)
    expect([...grouped.keys()].sort()).toEqual(["c-1", "c-2"])
    expect(grouped.get("c-1")).toHaveLength(1)
  })

  it("divides YTD earned by the spend those rebates were paid on, through the Compare helper", async () => {
    loadRate.mockResolvedValue(
      new Map<string, EarnedRateBasis>([
        ["c-1", { rebateEarned: 1_000, periodSpend: 40_000, ratePct: 2.5 }],
        ["c-2", { rebateEarned: 500, periodSpend: 10_000, ratePct: 5 }],
      ]),
    )
    const basis = await loadFacilityRebateYield("fac-1", rows, ASOF)
    expect(basis.rebateEarned).toBe(1_500)
    expect(basis.periodSpend).toBe(50_000)
    expect(basis.ratePct).toBeCloseTo(3, 10)
    expect(formatRebateYield(basis)).toBe("3.00%")

    const [contracts, facilityId, windowStart, asOf] = loadRate.mock.calls[0] as [
      Array<ContractRow & { rebates: unknown[] }>,
      string,
      Date,
      Date,
    ]
    expect(facilityId).toBe("fac-1")
    expect(windowStart).toEqual(new Date(2026, 0, 1))
    expect(asOf).toBe(ASOF)
    expect(contracts.map((c) => [c.id, c.rebates.length])).toEqual([
      ["c-1", 1],
      ["c-2", 1],
    ])
    expect(contracts[0]?.terms[0]?.termType).toBe("spend_rebate")
  })

  it("scopes the contract load to the facility's own contracts", async () => {
    loadRate.mockResolvedValue(new Map())
    await loadFacilityRebateYield("fac-1", rows, ASOF)
    const arg = (findMany.mock.calls[0] as unknown as [{ where: { AND: unknown[] } }])[0]
    expect(JSON.stringify(arg.where.AND[0])).toContain('"facilityId":"fac-1"')
    expect(arg.where.AND[1]).toEqual({ id: { in: ["c-1", "c-2"] } })
  })

  it("is '—' with no query when nothing was earned this year", async () => {
    const basis = await loadFacilityRebateYield("fac-1", [rows[1]!], ASOF)
    expect(basis).toEqual({ rebateEarned: 0, periodSpend: 0, ratePct: null })
    expect(findMany).not.toHaveBeenCalled()
    expect(formatRebateYield(basis)).toBe("—")
    expect(formatRebateYield({ ratePct: 5.333 })).toBe("5.33%")
  })

  it("the dashboard loads the yield from the facility's rebate rows, never from on-contract spend", () => {
    const summary = readFileSync(join(process.cwd(), "lib/dashboard/kpi-summary.ts"), "utf8")
    expect(summary).toContain("loadFacilityRebateYield(facilityId, rebateRows, referenceDate)")
    expect(summary).not.toContain("kpis.onContractSpendYTD)")
  })

  it("the dashboard tile prints the yield, its basis and the tooltip", () => {
    const client = readFileSync(
      join(process.cwd(), "components/facility/dashboard/dashboard-client.tsx"),
      "utf8",
    )
    expect(client).toContain("formatRebateYield(kpi.rebateYieldYTD)")
    expect(client).toContain("{REBATE_YIELD_BASIS_NOTE}")
    expect(client).toContain("{REBATE_YIELD_TOOLTIP}")
    expect(REBATE_YIELD_BASIS_NOTE).toBe("Rebates earned YTD ÷ the spend they were paid on")
    expect(REBATE_YIELD_TOOLTIP).toMatch(/carve-out/)
  })
})
