import { beforeEach, describe, expect, it, vi } from "vitest"

type RebateRow = {
  id: string
  contractId: string
  facilityId: string
  rebateEarned: number
  rebateCollected: number
  payPeriodStart: Date
  payPeriodEnd: Date
  collectionDate: Date | null
  notes: string
  engineVersion: string
  engineWarnings: string | null
}

let rebateStore: RebateRow[] = []
let nextId = 1

const contractRow = {
  id: "contract-vol-1",
  facilityId: "fac-1",
  name: "Test Volume",
  contractType: "standard",
  vendorId: "vendor-1",
  additionalVendorIds: [],
  effectiveDate: new Date("2024-01-01T00:00:00Z"),
  expirationDate: new Date("2030-12-31T00:00:00Z"),
  currentMarketShare: null,
  complianceRate: null,
  capitalLineItems: [],
  productCategory: null,
  terms: [
    {
      id: "term-vol-1",
      termName: "Volume Rebate",
      termType: "volume_rebate",
      rebateMethod: "cumulative",
      evaluationPeriod: "annual",
      effectiveStart: new Date("2024-01-01T00:00:00Z"),
      effectiveEnd: null,
      appliesTo: "all_products",
      categories: [],
      spendBaseline: null,
      baselineType: null,
      cptCodes: [],
      volumeType: null,
      tiers: [
        {
          tierNumber: 1,
          tierName: null,
          spendMin: 0,
          spendMax: null,
          rebateValue: 5,
          rebateType: "per_unit",
        },
      ],
    },
  ],
}

type WhereClause = Record<string, unknown>
type NotesFilter = { startsWith?: string }

const rowMatchesWhere = (r: RebateRow, where: WhereClause): boolean => {
  if (where.contractId && r.contractId !== where.contractId) return false
  const notes = where.notes as NotesFilter | undefined
  if (notes?.startsWith && !r.notes.startsWith(notes.startsWith)) return false
  const or = where.OR as Array<{ notes?: NotesFilter }> | undefined
  if (
    or &&
    !or.some((b) => b.notes?.startsWith && r.notes.startsWith(b.notes.startsWith))
  )
    return false
  if ("collectionDate" in where) {
    if (where.collectionDate === null) {
      if (r.collectionDate !== null) return false
    } else if (
      typeof where.collectionDate === "object" &&
      where.collectionDate !== null
    ) {
      const f = where.collectionDate as { not?: null }
      if ("not" in f && f.not === null && r.collectionDate === null) return false
    }
  }
  if (where.payPeriodEnd && typeof where.payPeriodEnd === "object") {
    const f = where.payPeriodEnd as { gt?: Date }
    if (f.gt && r.payPeriodEnd <= f.gt) return false
  }
  return true
}

vi.mock("@/lib/db", () => ({
  prisma: {
    $executeRaw: vi.fn(async () => 0),
    $transaction: async (fn: (tx: unknown) => unknown) =>
      fn((await import("@/lib/db")).prisma),
    contract: {
      findUnique: vi.fn(async () => contractRow),
      findMany: vi.fn(async () => []),
    },
    rebate: {
      deleteMany: vi.fn(async ({ where }: { where: WhereClause }) => {
        const before = rebateStore.length
        rebateStore = rebateStore.filter((r) => !rowMatchesWhere(r, where))
        return { count: before - rebateStore.length }
      }),
      findMany: vi.fn(async ({ where }: { where: WhereClause }) =>
        rebateStore.filter((r) => rowMatchesWhere(r, where)),
      ),
      createMany: vi.fn(
        async ({ data }: { data: Omit<RebateRow, "id">[] }) => {
          for (const row of data) {
            rebateStore.push({ id: String(nextId++), ...row })
          }
          return { count: data.length }
        },
      ),
      aggregate: vi.fn(async ({ where }: { where: WhereClause }) => {
        const matched = rebateStore.filter((r) => rowMatchesWhere(r, where))
        return {
          _sum: {
            rebateEarned: matched.reduce((s, r) => s + r.rebateEarned, 0),
          },
        }
      }),
    },
    cOGRecord: {
      findMany: vi.fn(async () => []),
      groupBy: vi.fn(async () => []),
    },
    case: {
      findMany: vi.fn(async () => []),
    },
    purchaseOrder: {
      findMany: vi.fn(async () => []),
    },
    contractPricing: {
      count: vi.fn(async () => 0),
    },
  },
}))

vi.mock("@/lib/actions/auth", () => ({
  requireFacility: vi.fn(async () => ({
    facility: { id: "fac-1", name: "Test" },
  })),
}))

vi.mock("@/lib/actions/contracts-auth", () => ({
  contractOwnershipWhere: (id: string) => ({ id, facilityId: "fac-1" }),
}))

const baseRow = {
  contractId: "contract-vol-1",
  facilityId: "fac-1",
  rebateCollected: 0,
  engineVersion: "test",
  engineWarnings: null,
}

describe("recomputeAccrualForContract — stale prior-writer rows (R1)", () => {
  beforeEach(() => {
    rebateStore = []
    nextId = 1
    rebateStore.push({
      id: String(nextId++),
      ...baseRow,
      rebateEarned: 26_751,
      payPeriodStart: new Date("2025-01-01T00:00:00Z"),
      payPeriodEnd: new Date("2025-12-31T00:00:00Z"),
      collectionDate: null,
      notes:
        "[auto-threshold-accrual] term:term-vol-1 currentMarketShare=57.5% · tier 2 · $26751.00",
    })
    rebateStore.push({
      id: String(nextId++),
      ...baseRow,
      rebateEarned: 38_775,
      payPeriodStart: new Date("2025-01-01T00:00:00Z"),
      payPeriodEnd: new Date("2025-12-31T00:00:00Z"),
      collectionDate: null,
      notes:
        "[auto-volume-accrual] term:term-vol-1 7755 units · tier 1 @ $5/unit",
    })
    rebateStore.push({
      id: String(nextId++),
      ...baseRow,
      rebateEarned: 1_000,
      payPeriodStart: new Date("2024-04-01T00:00:00Z"),
      payPeriodEnd: new Date("2024-06-30T00:00:00Z"),
      collectionDate: null,
      notes: "Q2 rebate check from vendor",
    })
    rebateStore.push({
      id: String(nextId++),
      ...baseRow,
      rebateEarned: 500,
      rebateCollected: 500,
      payPeriodStart: new Date("2024-01-01T00:00:00Z"),
      payPeriodEnd: new Date("2024-12-31T00:00:00Z"),
      collectionDate: new Date("2025-01-15T00:00:00Z"),
      notes: "[auto-threshold-accrual] term:term-vol-1 collected row",
    })
  })

  it("wipes stale prior-writer rows on recompute (term-type edit must not double-count)", async () => {
    const { recomputeAccrualForContract } = await import(
      "@/lib/actions/contracts/recompute-accrual"
    )

    await recomputeAccrualForContract("contract-vol-1")

    const staleThreshold = rebateStore.filter(
      (r) =>
        r.notes.startsWith("[auto-threshold-accrual]") &&
        r.collectionDate === null,
    )
    expect(staleThreshold).toHaveLength(0)

    expect(
      rebateStore.some((r) => r.notes === "Q2 rebate check from vendor"),
    ).toBe(true)

    expect(rebateStore.some((r) => r.collectionDate !== null)).toBe(true)

    const autoUncollected = rebateStore.filter(
      (r) => r.notes.startsWith("[auto-") && r.collectionDate === null,
    )
    for (const r of autoUncollected) {
      expect(r.notes.startsWith("[auto-volume-accrual]")).toBe(true)
    }
  })

  it("the wipe filter covers every writer prefix in the family", async () => {
    const { AUTO_ACCRUAL_PREFIXES } = await import(
      "@/lib/contracts/recompute/auto-accrual-prefixes"
    )
    expect(AUTO_ACCRUAL_PREFIXES).toEqual(
      expect.arrayContaining([
        "[auto-accrual]",
        "[auto-threshold-accrual]",
        "[auto-volume-accrual]",
        "[auto-carve-out-accrual]",
        "[auto-po-accrual]",
        "[auto-invoice-accrual]",
      ]),
    )

    const { prisma } = await import("@/lib/db")
    const { recomputeAccrualForContract } = await import(
      "@/lib/actions/contracts/recompute-accrual"
    )
    await recomputeAccrualForContract("contract-vol-1")

    const deleteCalls = (
      prisma.rebate.deleteMany as unknown as {
        mock: { calls: Array<[{ where: WhereClause }]> }
      }
    ).mock.calls
    const mainWipes = deleteCalls.filter(
      ([arg]) =>
        arg.where.contractId === "contract-vol-1" &&
        !("payPeriodEnd" in arg.where) &&
        Array.isArray(arg.where.OR),
    )
    expect(mainWipes.length).toBeGreaterThanOrEqual(1)
    const orPrefixes = (
      mainWipes[0][0].where.OR as Array<{ notes: { startsWith: string } }>
    ).map((b) => b.notes.startsWith)
    expect(orPrefixes).toEqual(
      expect.arrayContaining([...AUTO_ACCRUAL_PREFIXES]),
    )

    const futurePurges = deleteCalls.filter(
      ([arg]) =>
        arg.where.contractId === "contract-vol-1" &&
        "payPeriodEnd" in arg.where &&
        Array.isArray(arg.where.OR),
    )
    expect(futurePurges.length).toBeGreaterThanOrEqual(1)
  })
})
