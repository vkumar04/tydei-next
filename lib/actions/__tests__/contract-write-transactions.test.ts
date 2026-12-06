import { beforeEach, describe, expect, it, vi } from "vitest"

type Write = { model: string; op: string; args: unknown }

const state = vi.hoisted(() => ({
  committed: [] as Write[],
  failOn: null as string | null,
  topLevelWrites: [] as Write[],
}))

const harness = vi.hoisted(() => {
  const WRITE_OPS = ["create", "createMany", "update", "delete", "deleteMany", "upsert", "updateMany"]
  const MODELS = [
    "contract",
    "contractFacility",
    "contractProductCategory",
    "contractAmortizationSchedule",
    "contractTerm",
    "contractTermProduct",
    "contractTier",
    "vendorRenewalStageOverride",
  ]

  const result = (model: string, op: string, args: unknown): unknown => {
    if (op === "createMany" || op === "deleteMany" || op === "updateMany") return { count: 1 }
    if (model === "contract") return { id: "c-1", vendorId: "v-1", facilityId: "fac-1", additionalVendorIds: [] }
    if (model === "contractTerm") return { id: "term-1", contractId: "c-1", tiers: [] }
    if (model === "contractTier") return { id: `tier-${(args as { data: { tierNumber: number } }).data.tierNumber}` }
    return { id: "row" }
  }

  const reads: Record<string, Record<string, (args: unknown) => Promise<unknown>>> = {
    contract: {
      findUniqueOrThrow: async () => ({ id: "c-1", status: "active", expirationDate: new Date("2027-12-31") }),
      findUnique: async () => ({ facilityId: "fac-1", contractFacilities: [] }),
    },
    contractTerm: {
      findUniqueOrThrow: async () => ({ contractId: "c-1" }),
      findUnique: async () => ({ contractId: "c-1" }),
    },
    productCategory: { findMany: async () => [{ id: "cat-1" }] },
  }

  const build = (sink: (w: Write) => void) => {
    const client: Record<string, Record<string, (args: unknown) => Promise<unknown>>> = {}
    for (const model of MODELS) {
      client[model] = { ...reads[model] }
      for (const op of WRITE_OPS) {
        client[model][op] = async (args: unknown) => {
          if (state.failOn === `${model}.${op}`) throw new Error(`boom at ${model}.${op}`)
          sink({ model, op, args })
          return result(model, op, args)
        }
      }
    }
    client.productCategory = reads.productCategory
    return client
  }

  return { build }
})

vi.mock("@/lib/db", () => {
  const prisma = harness.build((w) => state.topLevelWrites.push(w))
  return {
    prisma: {
      ...prisma,
      $transaction: async <T,>(fn: (tx: typeof prisma) => Promise<T>): Promise<T> => {
        const staged: Write[] = []
        const tx = harness.build((w) => staged.push(w))
        const out = await fn(tx)
        state.committed.push(...staged)
        return out
      },
    },
  }
})

const sideEffects = vi.hoisted(() => ({
  logAudit: vi.fn(async (_args: unknown) => undefined),
  recomputeMatch: vi.fn(async (..._args: unknown[]) => undefined),
  recomputeAccrual: vi.fn(async (_contractId: string) => undefined),
}))

vi.mock("@/lib/actions/auth", () => ({
  requireFacility: vi.fn(async () => ({ facility: { id: "fac-1" }, user: { id: "u-1" } })),
}))
vi.mock("@/lib/actions/auth-permissions", () => ({ requireCanMutate: vi.fn(async () => undefined) }))
vi.mock("@/lib/contracts/health-system-facilities", () => ({
  assertFacilitiesInHealthSystem: vi.fn(async () => undefined),
  assertFacilitiesLinkableByCaller: vi.fn(async () => undefined),
}))
vi.mock("@/lib/audit", () => ({ logAudit: sideEffects.logAudit }))
vi.mock("next/cache", () => import("@/tests/setup/next-cache-mock"))
vi.mock("@/lib/actions/analytics/_cache", () => ({
  invalidateContractAnalytics: vi.fn(async () => undefined),
  invalidateFacilityAnalytics: vi.fn(async () => undefined),
  invalidateFacilitiesAnalytics: vi.fn(async () => undefined),
  invalidateVendorAnalytics: vi.fn(async () => undefined),
}))
vi.mock("@/lib/cog/recompute", () => ({ recomputeMatchStatusesForVendor: sideEffects.recomputeMatch }))
vi.mock("@/lib/case-costing/recompute-supply", () => ({
  recomputeCaseSupplyContractStatus: vi.fn(async () => undefined),
}))
vi.mock("@/lib/actions/contracts/recompute-accrual", () => ({
  recomputeAccrualForContract: sideEffects.recomputeAccrual,
}))
vi.mock("@/lib/serialize", () => ({ serialize: <T,>(x: T) => x }))

import { updateContract } from "@/lib/actions/contracts/update"
import { updateContractTerm, upsertContractTiers } from "@/lib/actions/contract-terms"

beforeEach(() => {
  vi.clearAllMocks()
  state.committed = []
  state.topLevelWrites = []
  state.failOn = null
  vi.spyOn(console, "error").mockImplementation(() => {})
})

const ops = (writes: Write[]) => writes.map((w) => `${w.model}.${w.op}`)

describe("updateContract — join-table rewrites run in one transaction", () => {
  const input = {
    name: "Renamed",
    facilityIds: ["fac-2"],
    categoryIds: ["cat-1"],
    amortizationShape: "symmetrical" as const,
  }

  it("routes every write through tx and commits them together", async () => {
    await updateContract("c-1", input)
    expect(state.topLevelWrites).toEqual([])
    expect(ops(state.committed)).toEqual([
      "contractFacility.deleteMany",
      "contractFacility.createMany",
      "contractProductCategory.deleteMany",
      "contractProductCategory.createMany",
      "contract.update",
      "contractAmortizationSchedule.deleteMany",
    ])
    expect(sideEffects.logAudit).toHaveBeenCalledTimes(1)
  })

  it("a mid-sequence failure leaves no partial writes and skips post-commit side effects", async () => {
    state.failOn = "contract.update"
    await expect(updateContract("c-1", input)).rejects.toThrow(/boom/)
    expect(state.committed).toEqual([])
    expect(state.topLevelWrites).toEqual([])
    expect(sideEffects.logAudit).not.toHaveBeenCalled()
    expect(sideEffects.recomputeMatch).not.toHaveBeenCalled()
  })

  it("clears another vendor's renewal stage override in the same transaction when the vendor changes", async () => {
    await updateContract("c-1", { vendorId: "v-1" })
    expect(state.topLevelWrites).toEqual([])
    const cleared = state.committed.find(
      (w) => w.model === "vendorRenewalStageOverride" && w.op === "deleteMany",
    )
    expect(cleared?.args).toEqual({ where: { contractId: "c-1", vendorId: { not: "v-1" } } })
  })

  it("leaves renewal stage overrides alone when the vendor is not part of the update", async () => {
    await updateContract("c-1", input)
    expect(ops(state.committed)).not.toContain("vendorRenewalStageOverride.deleteMany")
  })

  it("clears isMultiFacility when the facility join is emptied", async () => {
    await updateContract("c-1", { facilityIds: [] })
    const update = state.committed.find((w) => w.model === "contract" && w.op === "update")
    expect(update).toBeDefined()
    expect((update!.args as { data: { isMultiFacility?: boolean } }).data.isMultiFacility).toBe(false)
  })

  it("keeps an explicit isMultiFacility=true when the join is emptied", async () => {
    await updateContract("c-1", { facilityIds: [], isMultiFacility: true })
    const update = state.committed.find((w) => w.model === "contract" && w.op === "update")
    expect(update).toBeDefined()
    expect((update!.args as { data: { isMultiFacility?: boolean } }).data.isMultiFacility).toBe(true)
  })
})

describe("updateContractTerm — term update + product rewrite in one transaction", () => {
  it("routes the writes through tx", async () => {
    await updateContractTerm("term-1", { termName: "Spend", scopedItemNumbers: ["A-1", "B-2"] })
    expect(state.topLevelWrites).toEqual([])
    expect(ops(state.committed)).toEqual([
      "contractTerm.update",
      "contractTermProduct.deleteMany",
      "contractTermProduct.createMany",
    ])
    expect(sideEffects.recomputeAccrual).toHaveBeenCalledWith("c-1")
  })

  it("rolls back the term update when the product rewrite fails", async () => {
    state.failOn = "contractTermProduct.createMany"
    await expect(
      updateContractTerm("term-1", { termName: "Spend", scopedItemNumbers: ["A-1"] }),
    ).rejects.toThrow(/boom/)
    expect(state.committed).toEqual([])
    expect(state.topLevelWrites).toEqual([])
    expect(sideEffects.recomputeAccrual).not.toHaveBeenCalled()
  })
})

describe("upsertContractTiers — delete-all + recreate in one transaction", () => {
  const tiers = [
    { tierNumber: 1, spendMin: 0, spendMax: 100_000, rebateType: "percent_of_spend" as const, rebateValue: 0.02 },
    { tierNumber: 2, spendMin: 100_000, rebateType: "percent_of_spend" as const, rebateValue: 0.03 },
  ]

  it("routes the writes through tx", async () => {
    const created = await upsertContractTiers("term-1", tiers)
    expect(state.topLevelWrites).toEqual([])
    expect(ops(state.committed)).toEqual([
      "contractTier.deleteMany",
      "contractTier.create",
      "contractTier.create",
    ])
    expect(created).toHaveLength(2)
    expect(sideEffects.recomputeAccrual).toHaveBeenCalledWith("c-1")
  })

  it("a failing tier create leaves the old tiers intact", async () => {
    state.failOn = "contractTier.create"
    await expect(upsertContractTiers("term-1", tiers)).rejects.toThrow(/boom/)
    expect(state.committed).toEqual([])
    expect(state.topLevelWrites).toEqual([])
    expect(sideEffects.recomputeAccrual).not.toHaveBeenCalled()
  })
})
