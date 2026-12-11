import { describe, it, expect, vi, beforeEach } from "vitest"

const findMany = vi.hoisted(() => vi.fn(async (_args: unknown) => [] as unknown[]))

vi.mock("@/lib/db", () => ({
  prisma: {
    case: { findMany, count: vi.fn(async () => 0) },
  },
}))
vi.mock("@/lib/actions/auth", () => ({
  requireFacility: vi.fn(async () => ({ facility: { id: "fac-1" }, user: { id: "user-1" } })),
}))
vi.mock("@/lib/case-costing/payor-rate-schedule", () => ({
  loadPayorRateSchedule: vi.fn(async () => ({ contracts: [] })),
}))

import { getCasesForFacility } from "@/lib/actions/case-costing/cases-list"
import { getCases } from "@/lib/actions/cases"

const STABLE_ORDER = [{ dateOfSurgery: "desc" }, { id: "desc" }]

describe("case lists sort ties on surgery date by id", () => {
  beforeEach(() => findMany.mockClear())

  it("the case-costing list breaks surgery-date ties by id", async () => {
    await getCasesForFacility()
    expect(findMany.mock.calls[0]?.[0]).toMatchObject({ orderBy: STABLE_ORDER })
  })

  it("the paged case list breaks surgery-date ties by id", async () => {
    await getCases({ pageSize: 10 })
    expect(findMany.mock.calls[0]?.[0]).toMatchObject({ orderBy: STABLE_ORDER })
  })
})
