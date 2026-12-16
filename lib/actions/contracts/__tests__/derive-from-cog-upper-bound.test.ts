import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"

type DateRange = { gte?: Date; lte?: Date }

const aggregate = vi.hoisted(() =>
  vi.fn(async (_args: { where: { transactionDate: DateRange } }) => ({
    _sum: { extendedPrice: 1200 },
  })),
)

vi.mock("@/lib/db", () => ({ prisma: { cOGRecord: { aggregate } } }))
vi.mock("@/lib/actions/auth", () => ({
  requireFacility: vi.fn(async () => ({ facility: { id: "fac-1" }, user: { id: "user-1" } })),
}))

import { deriveContractTotalFromCOG } from "@/lib/actions/contracts/derive-from-cog"

const TODAY = new Date("2026-12-11T15:00:00Z")

describe("deriveContractTotalFromCOG annual window", () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(TODAY)
    aggregate.mockClear()
  })
  afterEach(() => vi.useRealTimers())

  it("stops the trailing 12 months at today so future-dated COG is not counted", async () => {
    await deriveContractTotalFromCOG("vendor-1")
    const range = aggregate.mock.calls[0]?.[0].where.transactionDate
    expect(range?.gte).toBeInstanceOf(Date)
    expect(range?.lte?.getTime()).toBe(TODAY.getTime())
  })
})
