import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"

const findMany = vi.fn()

vi.mock("@/lib/db", () => ({
  prisma: { payorContract: { findMany: (...a: unknown[]) => findMany(...a) } },
}))
vi.mock("@/lib/actions/auth", () => ({
  requireFacility: vi.fn().mockResolvedValue({ facility: { id: "fac-1" }, user: { id: "u-1" } }),
}))

import { getFacilityPayorContracts } from "@/lib/actions/payor-contracts"

function row(id: string, status: string, from: string, to: string) {
  return {
    id,
    payorName: `Payor ${id}`,
    payorType: "commercial",
    contractNumber: id,
    effectiveDate: new Date(`${from}T00:00:00Z`),
    expirationDate: new Date(`${to}T00:00:00Z`),
    status,
    cptRates: [],
    multiProcedureRule: {},
    implantPassthrough: false,
    implantMarkup: 0,
  }
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] })
  vi.setSystemTime(new Date("2026-12-04T15:00:00Z"))
})

afterEach(() => {
  vi.useRealTimers()
})

describe("payor contract 'Active Contracts' tile (s3-rule-term-dates)", () => {
  it("counts contracts in term today, never a stored status alone", async () => {
    findMany.mockResolvedValue([
      row("anthem-a", "active", "2023-06-01", "2026-05-31"),
      row("anthem-b", "active", "2023-06-01", "2026-05-31"),
      row("aetna", "active", "2026-01-01", "2027-12-31"),
      row("future", "active", "2027-01-01", "2028-12-31"),
      row("last-day", "active", "2025-01-01", "2026-12-04"),
      row("draft-in-term", "draft", "2026-01-01", "2027-12-31"),
    ])
    const rows = await getFacilityPayorContracts()
    const inTerm = rows.filter((c) => c.inTermToday).map((c) => c.id)
    expect(inTerm).toEqual(["aetna", "last-day"])
    expect(rows.find((c) => c.id === "anthem-a")?.status).toBe("expired")
  })

  it("the tile counts inTermToday", () => {
    const src = readFileSync(
      join(process.cwd(), "components/facility/case-costing/payor-contracts-manager.tsx"),
      "utf8",
    )
    expect(src).toContain("contracts?.filter((c) => c.inTermToday)")
    expect(src).not.toContain('filter((c) => c.status === "active")')
    expect(src).toContain("active and in term today")
  })
})
