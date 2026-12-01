import { describe, it, expect, vi, beforeEach } from "vitest"
import { readFileSync } from "node:fs"
import path from "node:path"

type RebateRow = {
  id: string
  contractId: string
  facilityId: string
  rebateEarned: number
  rebateCollected: number
  payPeriodStart: Date
  payPeriodEnd: Date
  collectionDate: Date | null
  notes: string | null
}

type FindManyArgs = {
  where: {
    contractId?: string
    payPeriodStart?: { lte?: Date }
    payPeriodEnd?: { gte?: Date }
    OR?: Array<{ notes?: { startsWith?: string } }>
  }
}

let rebates: RebateRow[] = []

const { contractFindMock, transactionMock } = vi.hoisted(() => ({
  contractFindMock: vi.fn(),
  transactionMock: vi.fn(),
}))

const rebateFindMany = vi.fn(async ({ where }: FindManyArgs) =>
  rebates.filter((r) => {
    if (where.contractId && r.contractId !== where.contractId) return false
    if (where.payPeriodStart?.lte && r.payPeriodStart > where.payPeriodStart.lte)
      return false
    if (where.payPeriodEnd?.gte && r.payPeriodEnd < where.payPeriodEnd.gte)
      return false
    if (where.OR) {
      const prefixes = where.OR.map((o) => o.notes?.startsWith ?? "")
      if (!prefixes.some((p) => (r.notes ?? "").startsWith(p))) return false
    }
    return true
  }),
)

const rebateCreate = vi.fn(
  async ({ data }: { data: Omit<RebateRow, "id"> }) => {
    const row: RebateRow = { ...data, id: `r-${rebates.length + 1}` }
    rebates.push(row)
    return row
  },
)

vi.mock("@/lib/db", () => {
  const prisma = {
    contract: { findUniqueOrThrow: contractFindMock },
    rebate: {
      findMany: (a: FindManyArgs) => rebateFindMany(a),
      create: (a: { data: Omit<RebateRow, "id"> }) => rebateCreate(a),
      findFirst: vi.fn(async () => null),
    },
    $transaction: async <T,>(fn: (tx: unknown) => Promise<T>) => {
      transactionMock()
      return fn(prisma)
    },
  }
  return { prisma }
})

vi.mock("@/lib/actions/auth", () => ({
  requireFacility: vi.fn(async () => ({
    facility: { id: "fac-test" },
    user: { id: "user-test" },
  })),
}))

vi.mock("@/lib/serialize", () => ({ serialize: <T,>(x: T) => x }))

import { createContractTransaction } from "@/lib/actions/contract-periods"
import { contractOwnershipWhere } from "@/lib/actions/contracts-auth"
import {
  AUTO_ACCRUAL_PREFIX,
  AUTO_ACCRUAL_PREFIXES,
  AUTO_VOLUME_PREFIX,
  MANUAL_ADJUSTMENT_PREFIX,
} from "@/lib/contracts/recompute/auto-accrual-prefixes"

function seedRow(partial: Partial<RebateRow> & { notes: string | null }): string {
  const id = `seed-${rebates.length + 1}`
  rebates.push({
    id,
    contractId: "c-1",
    facilityId: "fac-test",
    rebateEarned: 25000,
    rebateCollected: 0,
    payPeriodStart: new Date("2026-01-01"),
    payPeriodEnd: new Date("2026-03-31"),
    collectionDate: null,
    ...partial,
  })
  return id
}

const baseInput = {
  contractId: "c-1",
  type: "rebate" as const,
  rebateKind: "earned" as const,
  amount: 5000,
  description: "Q1 true-up",
  date: "2026-02-15",
}

beforeEach(() => {
  vi.clearAllMocks()
  rebates = []
  contractFindMock.mockResolvedValue({ id: "c-1" })
})

describe("createContractTransaction — manual earned overlap guard", () => {
  it("blocks a manual earned entry that falls inside an engine accrual period", async () => {
    const autoId = seedRow({ notes: `${AUTO_ACCRUAL_PREFIX} Q1 2026 · tier 1` })

    const result = await createContractTransaction(baseInput)

    expect(result).toEqual({
      kind: "overlap",
      rows: [
        {
          id: autoId,
          rebateEarned: 25000,
          payPeriodStart: new Date("2026-01-01").toISOString(),
          payPeriodEnd: new Date("2026-03-31").toISOString(),
        },
      ],
    })
    expect(rebateCreate).not.toHaveBeenCalled()
    expect(rebates).toHaveLength(1)
    expect(transactionMock).toHaveBeenCalledTimes(1)
  })

  it("matches every auto-accrual writer prefix, not only the spend writer", async () => {
    seedRow({ notes: `${AUTO_VOLUME_PREFIX} Q1 2026` })

    const result = await createContractTransaction(baseInput)

    expect(result.kind).toBe("overlap")
    expect(rebateCreate).not.toHaveBeenCalled()
  })

  it("writes the row with the [adjustment] prefix when the overlap is confirmed", async () => {
    seedRow({ notes: `${AUTO_ACCRUAL_PREFIX} Q1 2026` })

    const result = await createContractTransaction({
      ...baseInput,
      confirmOverlap: true,
    })

    expect(result.kind).toBe("rebate")
    expect(rebateCreate).toHaveBeenCalledTimes(1)
    const data = rebateCreate.mock.calls[0][0].data
    expect(data.notes).toBe(`${MANUAL_ADJUSTMENT_PREFIX} Q1 true-up`)
    expect(data.rebateEarned).toBe(5000)
    expect(data.rebateCollected).toBe(0)
    expect(data.collectionDate).toBeNull()
  })

  it("keeps the unprefixed earned write when no engine accrual covers the date", async () => {
    seedRow({
      notes: `${AUTO_ACCRUAL_PREFIX} Q2 2026`,
      payPeriodStart: new Date("2026-04-01"),
      payPeriodEnd: new Date("2026-06-30"),
    })
    seedRow({ notes: "manual note, not engine" })

    const result = await createContractTransaction(baseInput)

    expect(result.kind).toBe("rebate")
    const data = rebateCreate.mock.calls[0][0].data
    expect(data.notes).toBe("Q1 true-up")
    expect(data.payPeriodStart).toEqual(new Date("2026-02-15"))
    expect(data.payPeriodEnd).toEqual(new Date("2026-02-15"))
  })

  it("does not scope the overlap lookup across contracts", async () => {
    seedRow({ contractId: "c-other", notes: `${AUTO_ACCRUAL_PREFIX} Q1 2026` })

    const result = await createContractTransaction(baseInput)

    expect(result.kind).toBe("rebate")
  })
})

describe("adjustment prefix vs the engine wipe family", () => {
  it("is not one of the auto-accrual prefixes and no auto prefix matches it", () => {
    expect(AUTO_ACCRUAL_PREFIXES).not.toContain(MANUAL_ADJUSTMENT_PREFIX)
    const adjustmentNotes = `${MANUAL_ADJUSTMENT_PREFIX} Q1 true-up`
    for (const p of AUTO_ACCRUAL_PREFIXES) {
      expect(adjustmentNotes.startsWith(p)).toBe(false)
    }
  })
})

describe("createContractTransaction — ownership check", () => {
  it("scopes the contract lookup through contractOwnershipWhere", async () => {
    await createContractTransaction(baseInput)

    expect(contractFindMock).toHaveBeenCalledWith({
      where: contractOwnershipWhere("c-1", "fac-test"),
      select: { id: true },
    })
  })

  it("contract-periods.ts has no hand-rolled facility OR clause", () => {
    const src = readFileSync(
      path.resolve(__dirname, "../contract-periods.ts"),
      "utf8",
    )
    expect(src).not.toMatch(/contractFacilities:\s*\{\s*some/)
  })
})
