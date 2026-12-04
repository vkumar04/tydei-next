import { describe, it, expect, vi, beforeEach } from "vitest"

const m = vi.hoisted(() => {
  const tx = {
    $executeRaw: vi.fn(async () => 0),
    aICredit: { findFirst: vi.fn(), create: vi.fn() },
  }
  return {
    tx,
    findFirst: vi.fn(),
    transaction: vi.fn(async (fn: (t: typeof tx) => unknown) => fn(tx)),
  }
})

vi.mock("@/lib/db", () => ({
  prisma: {
    aICredit: { findFirst: m.findFirst },
    $transaction: m.transaction,
  },
}))

import {
  creditPeriodEnded,
  creditPeriodFor,
  ensureCurrentCreditRow,
  loadCurrentCreditRow,
} from "@/lib/ai/credit-period"

const NOW = new Date("2026-12-03T15:00:00Z")

function row(over: Record<string, unknown>) {
  return {
    id: "cr-old",
    facilityId: "f1",
    vendorId: null,
    tierId: "enterprise",
    monthlyCredits: 5000,
    usedCredits: 5000,
    rolloverCredits: 0,
    billingPeriodStart: new Date("2026-06-01T00:00:00Z"),
    billingPeriodEnd: new Date("2026-06-30T00:00:00Z"),
    ...over,
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  m.tx.aICredit.create.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({
    id: "cr-new",
    ...data,
  }))
})

describe("credit periods", () => {
  it("a period is the calendar month in UTC", () => {
    const { start, end } = creditPeriodFor(NOW)
    expect(start.toISOString()).toBe("2026-12-01T00:00:00.000Z")
    expect(end.toISOString()).toBe("2026-12-31T23:59:59.999Z")
  })

  it("a period has ended only once its last day is over", () => {
    const end = new Date("2026-12-31T00:00:00Z")
    expect(creditPeriodEnded({ billingPeriodEnd: end }, new Date("2026-12-31T23:00:00Z"))).toBe(false)
    expect(creditPeriodEnded({ billingPeriodEnd: end }, new Date("2027-01-01T00:00:01Z"))).toBe(true)
  })
})

describe("loadCurrentCreditRow", () => {
  it("returns the current period's row without taking the lock", async () => {
    const current = row({
      id: "cr-dec",
      usedCredits: 12,
      billingPeriodStart: new Date("2026-12-01T00:00:00Z"),
      billingPeriodEnd: new Date("2026-12-31T00:00:00Z"),
    })
    m.findFirst.mockResolvedValue(current)
    expect(await loadCurrentCreditRow({ facilityId: "f1" }, NOW)).toBe(current)
    expect(m.transaction).not.toHaveBeenCalled()
  })

  it("rolls an ended period into a fresh current row at the carried-over tier's limit", async () => {
    const june = row({ tierId: "professional", monthlyCredits: 2000, usedCredits: 2000 })
    m.findFirst.mockResolvedValue(june)
    m.tx.aICredit.findFirst.mockResolvedValue(june)

    const result = await loadCurrentCreditRow({ facilityId: "f1" }, NOW)

    expect(m.tx.$executeRaw).toHaveBeenCalledTimes(1)
    const data = m.tx.aICredit.create.mock.calls[0][0].data
    expect(data).toEqual({
      facilityId: "f1",
      tierId: "professional",
      monthlyCredits: 2000,
      usedCredits: 0,
      rolloverCredits: 0,
      billingPeriodStart: new Date("2026-12-01T00:00:00.000Z"),
      billingPeriodEnd: new Date("2026-12-31T23:59:59.999Z"),
    })
    expect(result.id).toBe("cr-new")
  })

  it("an over-granted row rolls over at the tier limit, not its stored allowance", async () => {
    const june = row({ monthlyCredits: 1_000_000, usedCredits: 406 })
    m.findFirst.mockResolvedValue(june)
    m.tx.aICredit.findFirst.mockResolvedValue(june)
    await loadCurrentCreditRow({ facilityId: "f1" }, NOW)
    expect(m.tx.aICredit.create.mock.calls[0][0].data).toMatchObject({
      tierId: "enterprise",
      monthlyCredits: 5000,
    })
  })

  it("creates the first row for a tenant with none at the default tier", async () => {
    m.findFirst.mockResolvedValue(null)
    m.tx.aICredit.findFirst.mockResolvedValue(null)
    await loadCurrentCreditRow({ vendorId: "v1" }, NOW)
    expect(m.tx.aICredit.create.mock.calls[0][0].data).toMatchObject({
      vendorId: "v1",
      tierId: "enterprise",
      monthlyCredits: 5000,
    })
  })

  it("does not create a second row when a concurrent caller rolled the period first", async () => {
    const june = row({})
    const december = row({
      id: "cr-dec",
      usedCredits: 0,
      billingPeriodStart: new Date("2026-12-01T00:00:00Z"),
      billingPeriodEnd: new Date("2026-12-31T00:00:00Z"),
    })
    m.findFirst.mockResolvedValue(june)
    m.tx.aICredit.findFirst.mockResolvedValue(december)

    expect(await loadCurrentCreditRow({ facilityId: "f1" }, NOW)).toBe(december)
    expect(m.tx.$executeRaw).toHaveBeenCalledTimes(1)
    expect(m.tx.aICredit.create).not.toHaveBeenCalled()
  })

  it("locks per owner before re-reading", async () => {
    m.tx.aICredit.findFirst.mockResolvedValue(null)
    await ensureCurrentCreditRow(m.tx as never, { facilityId: "f1" }, NOW)
    const [strings, key] = m.tx.$executeRaw.mock.calls[0] as unknown as [TemplateStringsArray, string]
    expect(strings.join("?")).toContain("pg_advisory_xact_lock")
    expect(key).toBe("ai-credit:facility:f1")
    expect(m.tx.$executeRaw.mock.invocationCallOrder[0]).toBeLessThan(
      m.tx.aICredit.findFirst.mock.invocationCallOrder[0]!,
    )
  })
})
