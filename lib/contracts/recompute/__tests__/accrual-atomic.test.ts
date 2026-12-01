import { describe, it, expect, vi, beforeEach } from "vitest"

type Call = { scope: "prisma" | "tx"; op: string; args: unknown[] }

const h = vi.hoisted(() => {
  const calls: Call[] = []
  const state = {
    contract: null as unknown,
    cogRows: [] as unknown[],
    cogError: null as Error | null,
    pricing: [] as unknown[],
    collectedOutside: [] as { id: string; collectionDate: Date }[],
    collectedInTx: [] as { id: string; collectionDate: Date }[][],
  }
  const log =
    (scope: Call["scope"], op: string, impl: (...a: unknown[]) => unknown) =>
    async (...args: unknown[]) => {
      calls.push({ scope, op, args })
      return impl(...args)
    }
  const isCollectedRead = (args: unknown[]) => {
    const where = (args[0] as { where?: { collectionDate?: unknown } })?.where
    return (
      typeof where?.collectionDate === "object" &&
      where?.collectionDate !== null
    )
  }
  const rebate = (scope: Call["scope"]) => ({
    deleteMany: log(scope, "rebate.deleteMany", () => ({ count: 2 })),
    createMany: log(scope, "rebate.createMany", (a) => ({
      count: (a as { data: unknown[] }).data.length,
    })),
    aggregate: log(scope, "rebate.aggregate", () => ({
      _sum: { rebateEarned: 0 },
    })),
    findMany: log(scope, "rebate.findMany", (a) => {
      const select = (a as { select?: Record<string, boolean> }).select ?? {}
      if (isCollectedRead([a]) && select.id) {
        if (scope === "tx") {
          const next = state.collectedInTx.shift()
          if (!next) return state.collectedOutside
          state.collectedOutside = next
          return next
        }
        return state.collectedOutside
      }
      return []
    }),
  })
  const tx = {
    $executeRaw: log("tx", "$executeRaw", () => 0),
    rebate: rebate("tx"),
  }
  const prisma = {
    $transaction: log("prisma", "$transaction", (fn) =>
      (fn as (t: typeof tx) => unknown)(tx),
    ),
    contract: {
      findUnique: log("prisma", "contract.findUnique", () => state.contract),
      findMany: log("prisma", "contract.findMany", () => []),
    },
    contractPricing: {
      count: log("prisma", "contractPricing.count", () => state.pricing.length),
      findMany: log("prisma", "contractPricing.findMany", () => state.pricing),
    },
    cOGRecord: {
      findMany: log("prisma", "cOGRecord.findMany", () => {
        if (state.cogError) throw state.cogError
        return state.cogRows
      }),
      groupBy: log("prisma", "cOGRecord.groupBy", () => []),
    },
    rebate: rebate("prisma"),
  }
  return { calls, state, prisma }
})

vi.mock("@/lib/db", () => ({ prisma: h.prisma }))
vi.mock("@/lib/actions/contracts-auth", () => ({
  contractOwnershipWhere: (id: string) => ({ id }),
}))

import {
  CollectedRowsChangedError,
  recomputeAccrualForContractWithFacility,
} from "@/lib/contracts/recompute/accrual-engine"

const spendContract = {
  id: "c-atomic",
  vendorId: "v-1",
  additionalVendorIds: [],
  facilityId: "fac-1",
  contractType: "usage",
  effectiveDate: new Date("2025-01-01T00:00:00Z"),
  expirationDate: new Date("2025-12-31T00:00:00Z"),
  complianceRate: null,
  currentMarketShare: null,
  capitalLineItems: [],
  productCategory: null,
  terms: [
    {
      id: "term-spend",
      termName: "Spend",
      termType: "spend_rebate",
      appliesTo: "all_products",
      categories: [],
      cptCodes: [],
      rebateMethod: "cumulative",
      evaluationPeriod: "monthly",
      effectiveStart: null,
      effectiveEnd: null,
      spendBaseline: null,
      baselineType: null,
      growthOnly: false,
      tiers: [
        {
          tierNumber: 1,
          tierName: null,
          spendMin: 0,
          spendMax: null,
          rebateValue: 0.03,
          rebateType: "percent_of_spend",
        },
      ],
    },
  ],
}

const carveOutOnlyContract = {
  ...spendContract,
  id: "c-carve",
  terms: [
    {
      ...spendContract.terms[0],
      id: "term-carve",
      termName: "Carve",
      termType: "carve_out",
      evaluationPeriod: "annual",
      tiers: [],
    },
  ],
}

const opsIn = (scope: Call["scope"], op: string) =>
  h.calls.filter((c) => c.scope === scope && c.op === op)

beforeEach(() => {
  h.calls.length = 0
  h.state.contract = spendContract
  h.state.cogRows = [
    {
      transactionDate: new Date("2025-03-10T00:00:00Z"),
      extendedPrice: 1000,
      category: null,
    },
  ]
  h.state.cogError = null
  h.state.pricing = []
  h.state.collectedOutside = []
  h.state.collectedInTx = []
})

describe("recomputeAccrualForContractWithFacility — atomic persist", () => {
  it("runs every wipe and insert inside one transaction behind the advisory lock", async () => {
    const r = await recomputeAccrualForContractWithFacility("c-atomic", "fac-1")

    expect(opsIn("prisma", "$transaction")).toHaveLength(1)
    expect(opsIn("prisma", "rebate.deleteMany")).toHaveLength(0)
    expect(opsIn("prisma", "rebate.createMany")).toHaveLength(0)

    const txOps = h.calls.filter((c) => c.scope === "tx").map((c) => c.op)
    expect(txOps[0]).toBe("$executeRaw")
    const firstCreate = txOps.indexOf("rebate.createMany")
    const lastDelete = txOps.lastIndexOf("rebate.deleteMany")
    expect(lastDelete).toBeGreaterThan(0)
    expect(firstCreate).toBeGreaterThan(lastDelete)
    expect(opsIn("tx", "rebate.createMany")).toHaveLength(1)

    const opts = opsIn("prisma", "$transaction")[0].args[1] as {
      timeout: number
    }
    expect(opts.timeout).toBe(30_000)

    const rows = (opsIn("tx", "rebate.createMany")[0].args[0] as {
      data: { rebateEarned: number; notes: string }[]
    }).data
    expect(rows).toHaveLength(1)
    expect(rows[0].rebateEarned).toBeCloseTo(30, 6)
    expect(r.inserted).toBe(1)
    expect(r.deleted).toBe(2)
  })

  it("takes the lock keyed on the contract id", async () => {
    await recomputeAccrualForContractWithFacility("c-atomic", "fac-1")
    const [lock] = opsIn("tx", "$executeRaw")
    const [strings, ...values] = lock.args as [TemplateStringsArray, ...unknown[]]
    expect(strings.join("?")).toContain("pg_advisory_xact_lock(hashtext(?))")
    expect(values).toEqual(["c-atomic"])
  })

  it("does not pass skipDuplicates (Rebate has no unique key)", async () => {
    await recomputeAccrualForContractWithFacility("c-atomic", "fac-1")
    const args = opsIn("tx", "rebate.createMany")[0].args[0] as Record<
      string,
      unknown
    >
    expect(args).not.toHaveProperty("skipDuplicates")
  })

  it("a throw during compute deletes nothing", async () => {
    h.state.cogError = new Error("db down")
    await expect(
      recomputeAccrualForContractWithFacility("c-atomic", "fac-1"),
    ).rejects.toThrow("db down")
    expect(opsIn("prisma", "$transaction")).toHaveLength(0)
    expect(h.calls.some((c) => c.op === "rebate.deleteMany")).toBe(false)
    expect(h.calls.some((c) => c.op === "rebate.createMany")).toBe(false)
  })
})

describe("recomputeAccrualForContractWithFacility — concurrent collection", () => {
  const collected = { id: "r-1", collectionDate: new Date("2025-04-01") }

  it("retries when a row is collected between compute and persist", async () => {
    h.state.collectedInTx = [[collected]]

    const r = await recomputeAccrualForContractWithFacility("c-atomic", "fac-1")

    expect(opsIn("prisma", "$transaction")).toHaveLength(2)
    expect(opsIn("tx", "rebate.createMany")).toHaveLength(1)
    expect(r.inserted).toBe(1)
  })

  it("gives up with CollectedRowsChangedError when the collected set never settles", async () => {
    h.state.collectedInTx = [1, 2, 3].map((d) => [
      { id: "r-1", collectionDate: new Date(Date.UTC(2025, 3, d)) },
    ])
    await expect(
      recomputeAccrualForContractWithFacility("c-atomic", "fac-1"),
    ).rejects.toBeInstanceOf(CollectedRowsChangedError)
    expect(opsIn("prisma", "$transaction")).toHaveLength(3)
    expect(opsIn("tx", "rebate.createMany")).toHaveLength(0)
  })
})

describe("carve-out-only contract", () => {
  beforeEach(() => {
    h.state.contract = carveOutOnlyContract
    h.state.cogRows = [
      {
        vendorItemNo: "SKU-1",
        quantity: 10,
        unitCost: 100,
        extendedPrice: 1000,
        transactionDate: new Date("2025-03-10T00:00:00Z"),
        category: null,
      },
    ]
  })

  const carveRows = () =>
    opsIn("tx", "rebate.createMany").flatMap(
      (c) =>
        (c.args[0] as { data: { rebateEarned: number; notes: string }[] }).data,
    )

  it("rewrites its carve-out rows instead of wiping and returning early", async () => {
    h.state.pricing = [
      {
        id: "p-1",
        vendorItemNo: "SKU-1",
        carveOutPercent: 0.1,
        createdAt: new Date("2025-01-01"),
      },
    ]
    const r = await recomputeAccrualForContractWithFacility("c-carve", "fac-1")

    expect(opsIn("prisma", "$transaction")).toHaveLength(1)
    const rows = carveRows()
    expect(rows).toHaveLength(1)
    expect(rows[0].notes.startsWith("[auto-carve-out-accrual] term:term-carve")).toBe(true)
    expect(rows[0].rebateEarned).toBeCloseTo(100, 6)
    expect(r.inserted).toBe(1)
    expect(r.carveOutTermsMissingPricing).toEqual([])
  })

  it("counts a duplicated SKU line once: $1,000 at 10% earns $100, not $200", async () => {
    h.state.pricing = [
      {
        id: "p-1",
        vendorItemNo: "SKU-1",
        carveOutPercent: 0.1,
        createdAt: new Date("2025-01-01"),
      },
      {
        id: "p-2",
        vendorItemNo: "SKU-1",
        carveOutPercent: 0.1,
        createdAt: new Date("2025-01-02"),
      },
      {
        id: "p-3",
        vendorItemNo: " sku-1 ",
        carveOutPercent: 0.1,
        createdAt: new Date("2025-01-03"),
      },
    ]
    const r = await recomputeAccrualForContractWithFacility("c-carve", "fac-1")
    const rows = carveRows()
    expect(rows).toHaveLength(1)
    expect(rows[0].rebateEarned).toBeCloseTo(100, 6)
    expect(rows[0].notes).toContain("1 carve lines")
    expect(r.sumEarned).toBeCloseTo(100, 6)
  })

  it("a contract with no accrual terms at all still wipes stale rows atomically", async () => {
    h.state.contract = { ...spendContract, terms: [] }
    const r = await recomputeAccrualForContractWithFacility("c-atomic", "fac-1")
    expect(opsIn("prisma", "$transaction")).toHaveLength(1)
    expect(opsIn("tx", "$executeRaw")).toHaveLength(1)
    expect(opsIn("tx", "rebate.deleteMany").length).toBeGreaterThan(0)
    expect(opsIn("tx", "rebate.createMany")).toHaveLength(0)
    expect(r.inserted).toBe(0)
  })
})
