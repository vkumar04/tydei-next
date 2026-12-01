import { describe, it, expect, vi, beforeEach } from "vitest"

const { findManyMock, deleteManyMock, createManyMock } = vi.hoisted(() => {
  return {
    findManyMock: vi.fn(),
    deleteManyMock: vi.fn(),
    createManyMock: vi.fn(),
  }
})

vi.mock("@/lib/db", () => ({
  prisma: {
    $executeRaw: vi.fn(async () => 0),
    $transaction: async (fn: (tx: unknown) => unknown) =>
      fn((await import("@/lib/db")).prisma),
    case: { findMany: findManyMock },
    rebate: { findMany: vi.fn().mockResolvedValue([]), deleteMany: deleteManyMock, createMany: createManyMock },
  },
}))

import { recomputeVolumeAccrualForTerm } from "@/lib/contracts/recompute/volume"

const TERM_BASE = {
  id: "term-1",
  cptCodes: ["27447"],
  rebateMethod: "cumulative",
  evaluationPeriod: "annual",
  effectiveStart: new Date(Date.UTC(2025, 0, 1)),
  effectiveEnd: new Date(Date.UTC(2026, 11, 31)),
  tiers: [
    {
      tierNumber: 1,
      tierName: "Tier 1",
      spendMin: 0,
      spendMax: 49,
      rebateValue: 100,
    },
    {
      tierNumber: 2,
      tierName: "Tier 2",
      spendMin: 50,
      spendMax: null,
      rebateValue: 250,
    },
  ],
}

beforeEach(() => {
  findManyMock.mockReset()
  deleteManyMock.mockReset().mockResolvedValue({ count: 0 })
  createManyMock.mockReset().mockResolvedValue({ count: 0 })
})

describe("recomputeVolumeAccrualForTerm", () => {
  it("noop when the term has no CPT codes", async () => {
    const r = await recomputeVolumeAccrualForTerm({
      contractId: "c-1",
      facilityId: "f-1",
      contractEffectiveDate: new Date(Date.UTC(2025, 0, 1)),
      contractExpirationDate: new Date(Date.UTC(2026, 11, 31)),
      term: { ...TERM_BASE, cptCodes: [] },
    })
    expect(r).toEqual({ inserted: 0, sumEarned: 0 })
    expect(findManyMock).not.toHaveBeenCalled()
    expect(createManyMock).not.toHaveBeenCalled()
  })

  it("counts CPT occurrences and persists at top-tier rate", async () => {
    findManyMock.mockResolvedValue(
      Array.from({ length: 60 }, (_, i) => ({
        id: `case-${i}`,
        dateOfSurgery: new Date(Date.UTC(2025, 5, 1 + (i % 28))),
        procedures: [{ cptCode: "27447" }],
      })),
    )
    const r = await recomputeVolumeAccrualForTerm({
      contractId: "c-1",
      facilityId: "f-1",
      contractEffectiveDate: new Date(Date.UTC(2025, 0, 1)),
      contractExpirationDate: new Date(Date.UTC(2026, 11, 31)),
      term: TERM_BASE,
    })
    expect(r.inserted).toBeGreaterThan(0)
    expect(r.sumEarned).toBe(15_000)
    expect(deleteManyMock).toHaveBeenCalledOnce()
    expect(createManyMock).toHaveBeenCalledOnce()
    const writeArgs = createManyMock.mock.calls[0][0]
    expect(writeArgs.data[0].notes).toContain("[auto-volume-accrual] term:term-1")
  })

  it("dedupes occurrences by caseId+cptCode (one per case)", async () => {
    findManyMock.mockResolvedValue([
      {
        id: "case-A",
        dateOfSurgery: new Date(Date.UTC(2025, 5, 1)),
        procedures: [{ cptCode: "27447" }, { cptCode: "27447" }],
      },
      {
        id: "case-B",
        dateOfSurgery: new Date(Date.UTC(2025, 5, 2)),
        procedures: [{ cptCode: "27447" }, { cptCode: "27447" }],
      },
    ])
    const r = await recomputeVolumeAccrualForTerm({
      contractId: "c-1",
      facilityId: "f-1",
      contractEffectiveDate: new Date(Date.UTC(2025, 0, 1)),
      contractExpirationDate: new Date(Date.UTC(2026, 11, 31)),
      term: TERM_BASE,
    })
    expect(r.sumEarned).toBe(200)
  })

  it("filters out CPT codes not in the term's cptCodes list", async () => {
    findManyMock.mockResolvedValue([
      {
        id: "case-A",
        dateOfSurgery: new Date(Date.UTC(2025, 5, 1)),
        procedures: [{ cptCode: "27447" }, { cptCode: "OTHER" }],
      },
    ])
    const r = await recomputeVolumeAccrualForTerm({
      contractId: "c-1",
      facilityId: "f-1",
      contractEffectiveDate: new Date(Date.UTC(2025, 0, 1)),
      contractExpirationDate: new Date(Date.UTC(2026, 11, 31)),
      term: TERM_BASE,
    })
    expect(r.sumEarned).toBe(100)
  })

  it("respects the term's effective window when filtering cases", async () => {
    findManyMock.mockImplementation(
      async ({ where }: { where: { dateOfSurgery: { gte: Date } } }) => {
        const inWindow = {
          id: "case-in",
          dateOfSurgery: new Date(Date.UTC(2025, 5, 1)),
          procedures: [{ cptCode: "27447" }],
        }
        return where.dateOfSurgery.gte.getTime() <= inWindow.dateOfSurgery.getTime()
          ? [inWindow]
          : []
      },
    )
    const r = await recomputeVolumeAccrualForTerm({
      contractId: "c-1",
      facilityId: "f-1",
      contractEffectiveDate: new Date(Date.UTC(2025, 0, 1)),
      contractExpirationDate: new Date(Date.UTC(2026, 11, 31)),
      term: TERM_BASE,
    })
    expect(r.sumEarned).toBe(100)
  })

  it("idempotent: prior auto-volume rows for the term are deleted before insert", async () => {
    findManyMock.mockResolvedValue([])
    await recomputeVolumeAccrualForTerm({
      contractId: "c-1",
      facilityId: "f-1",
      contractEffectiveDate: new Date(Date.UTC(2025, 0, 1)),
      contractExpirationDate: new Date(Date.UTC(2026, 11, 31)),
      term: TERM_BASE,
    })
    expect(deleteManyMock).toHaveBeenCalledWith({
      where: {
        contractId: "c-1",
        collectionDate: null,
        OR: [
          { notes: { startsWith: "[auto-volume-accrual] term:term-1" } },
          { termId: "term-1", notes: { startsWith: "[auto-true-up]" } },
        ],
      },
    })
  })
})
