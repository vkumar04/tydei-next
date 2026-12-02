import { describe, it, expect, vi, beforeEach } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"

const { proposalFindManyMock, requireVendorMock } = vi.hoisted(() => ({
  proposalFindManyMock: vi.fn(),
  requireVendorMock: vi.fn(),
}))

vi.mock("@/lib/db", () => ({
  prisma: { dividendProposal: { findMany: proposalFindManyMock } },
}))

vi.mock("@/lib/actions/auth", () => ({
  requireVendor: requireVendorMock,
}))

vi.mock("@/lib/serialize", () => ({
  serialize: <T,>(v: T): T => v,
}))

import { listDividendProposals } from "@/lib/actions/dividend-proposals"
import {
  DEFAULT_PROFORMA_LINE_ITEMS,
  EMPTY_PURCHASE_SCENARIO,
} from "@/lib/financial-analysis/proforma-pnl"

const CAPITAL_HEAVY_PAYLOAD = {
  lineItems: DEFAULT_PROFORMA_LINE_ITEMS,
  purchase: {
    ...EMPTY_PURCHASE_SCENARIO,
    productName: "Robot",
    incrementalCases: 200,
    recurringAnnualCost: 120_000,
    capitalOutlay: 5_000_000,
  },
  payorGroupNames: [],
  quarterEdits: {},
  percentOfMedicare: 120,
  medicareRateOverride: null,
}

beforeEach(() => {
  vi.clearAllMocks()
  requireVendorMock.mockResolvedValue({
    vendor: { id: "v-1" },
    user: { id: "u-1" },
  })
})

describe("listDividendProposals — derives, never reads the cache columns", () => {
  it("returns the recomputed figures even when the stored columns disagree", async () => {
    proposalFindManyMock.mockResolvedValue([
      {
        id: "p-1",
        name: "Robot",
        facilityKey: null,
        facilityLabel: "Lighthouse Surgical Center",
        payload: CAPITAL_HEAVY_PAYLOAD,
        createdAt: new Date("2026-08-01T00:00:00Z"),
        updatedAt: new Date("2026-08-01T00:00:00Z"),
        verdict: "accretive",
        annualDividendImpact: 354_838.4,
      },
    ])

    const [row] = await listDividendProposals()

    expect(row.recomputed).toBe(true)
    expect(row.annualDividendImpact).toBe(-645_161.6)
    expect(row.verdict).toBe("dilutive")
    expect(row.annualDividendImpact).not.toBe(354_838.4)
    expect(row.verdict).not.toBe("accretive")
  })

  it("reports recomputed:false with null figures when the payload can't drive the engine", async () => {
    proposalFindManyMock.mockResolvedValue([
      {
        id: "p-2",
        name: "Drifted",
        facilityKey: null,
        facilityLabel: "Lighthouse Surgical Center",
        payload: { lineItems: "not-a-statement" },
        createdAt: new Date("2026-08-01T00:00:00Z"),
        updatedAt: new Date("2026-08-01T00:00:00Z"),
      },
    ])

    const [row] = await listDividendProposals()

    expect(row.recomputed).toBe(false)
    expect(row.annualDividendImpact).toBeNull()
    expect(row.netPresentValue).toBeNull()
    expect(row.paybackYears).toBeNull()
    expect(row.noiImpact).toBeNull()
    expect(row.verdict).toBeNull()
  })

  it("never leaks the payload or the vendorId to the client", async () => {
    proposalFindManyMock.mockResolvedValue([
      {
        id: "p-3",
        name: "Robot",
        facilityKey: null,
        facilityLabel: "Lighthouse Surgical Center",
        payload: CAPITAL_HEAVY_PAYLOAD,
        vendorId: "v-1",
        createdAt: new Date("2026-08-01T00:00:00Z"),
        updatedAt: new Date("2026-08-01T00:00:00Z"),
      },
    ])

    const [row] = await listDividendProposals()

    expect(row).not.toHaveProperty("payload")
    expect(row).not.toHaveProperty("vendorId")
  })
})

describe("the cache columns stay out of every Prisma clause", () => {
  const SOURCE = readFileSync(
    join(process.cwd(), "lib/actions/dividend-proposals.ts"),
    "utf8",
  )

  const CACHE_COLUMNS = [
    "verdict",
    "annualDividendImpact",
    "netPresentValue",
    "paybackYears",
    "noiImpact",
  ] as const

  it("LIST_SELECT reads the payload and none of the cache columns", () => {
    const listSelect = SOURCE.match(/const LIST_SELECT = \{[^}]*\}/)?.[0]
    expect(listSelect, "LIST_SELECT should be findable").toBeTruthy()
    expect(listSelect).toContain("payload: true")
    for (const column of CACHE_COLUMNS) {
      expect(
        listSelect,
        `${column} is a stale cache of the payload — derive it with resolveDividendProposalSummary instead of selecting it`,
      ).not.toContain(`${column}: true`)
    }
  })

  it("no where/orderBy clause filters or sorts on a cache column", () => {
    const clauses = SOURCE.match(/(where|orderBy):\s*\{[^}]*\}/g) ?? []
    for (const clause of clauses) {
      for (const column of CACHE_COLUMNS) {
        expect(
          clause,
          `${column} appears in a Prisma clause — it is a cache, not a source of truth`,
        ).not.toContain(column)
      }
    }
  })
})
