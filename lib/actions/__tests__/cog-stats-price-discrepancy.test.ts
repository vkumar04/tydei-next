import { describe, it, expect, vi } from "vitest"

type SuppressedRow = {
  savingsAmount: number | null
  savingsSuppressedReason: string | null
  uomMismatch: boolean
}

const rows: SuppressedRow[] = [
  { savingsAmount: null, savingsSuppressedReason: "uom_mismatch", uomMismatch: true },
  { savingsAmount: null, savingsSuppressedReason: "exceeds_spend", uomMismatch: false },
  { savingsAmount: null, savingsSuppressedReason: null, uomMismatch: true },
  { savingsAmount: null, savingsSuppressedReason: null, uomMismatch: true },
  { savingsAmount: 15, savingsSuppressedReason: null, uomMismatch: false },
  { savingsAmount: null, savingsSuppressedReason: null, uomMismatch: false },
]

type SuppressedWhere = {
  savingsAmount?: null
  OR?: Array<Record<string, unknown>>
}

const groupBy = vi.fn(async (args: { by: string[]; where: SuppressedWhere }) => {
  if (!args.by.includes("savingsSuppressedReason")) return []
  const matching = rows.filter(
    (r) =>
      (args.where.savingsAmount !== null || r.savingsAmount === null) &&
      (r.savingsSuppressedReason !== null || r.uomMismatch),
  )
  const groups = new Map<string, { savingsSuppressedReason: string | null; uomMismatch: boolean; n: number }>()
  for (const r of matching) {
    const key = `${r.savingsSuppressedReason}|${r.uomMismatch}`
    const g = groups.get(key) ?? {
      savingsSuppressedReason: r.savingsSuppressedReason,
      uomMismatch: r.uomMismatch,
      n: 0,
    }
    g.n += 1
    groups.set(key, g)
  }
  return [...groups.values()].map((g) => ({
    savingsSuppressedReason: g.savingsSuppressedReason,
    uomMismatch: g.uomMismatch,
    _count: { id: g.n },
  }))
})

vi.mock("@/lib/db", () => ({
  prisma: {
    cOGRecord: {
      count: vi.fn(async () => 0),
      aggregate: vi.fn(async () => ({
        _sum: { extendedPrice: 0 },
        _min: { transactionDate: null },
        _max: { transactionDate: null },
      })),
      groupBy: (args: { by: string[]; where: SuppressedWhere }) => groupBy(args),
    },
    vendor: { findMany: vi.fn(async () => []) },
  },
}))

vi.mock("@/lib/actions/auth", () => ({
  requireFacility: async () => ({ facility: { id: "fac-1" }, user: { id: "u-1" } }),
}))
vi.mock("@/lib/serialize", () => ({ serialize: <T,>(v: T) => v }))

import { getCOGStats } from "@/lib/actions/cog-records"

describe("getCOGStats price discrepancies", () => {
  it("counts the rows the table labels, including stale uomMismatch rows with no stored reason", async () => {
    const stats = await getCOGStats()
    expect(stats.priceDiscrepancyByReason).toEqual({ uom_mismatch: 3, exceeds_spend: 1 })
    expect(stats.priceDiscrepancyCount).toBe(4)
    const call = groupBy.mock.calls.find(([a]) => a.by.includes("savingsSuppressedReason"))
    expect(call?.[0].where).toMatchObject({ facilityId: "fac-1", savingsAmount: null })
  })
})
