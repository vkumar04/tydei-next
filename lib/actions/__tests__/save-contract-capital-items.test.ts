import { beforeEach, describe, expect, it, vi } from "vitest"

const db = vi.hoisted(() => ({
  contract: null as Record<string, unknown> | null,
  inTransaction: 0,
  writes: [] as { op: string; inTransaction: boolean; args: unknown }[],
  audit: [] as { action: string; metadata: unknown }[],
}))

const mocks = vi.hoisted(() => ({
  requireFacility: vi.fn(),
  requireCanMutate: vi.fn(),
  recomputeAccruals: vi.fn(),
}))

vi.mock("@/lib/db", () => {
  const write = (op: string) =>
    vi.fn(async (args: unknown) => {
      db.writes.push({ op, inTransaction: db.inTransaction > 0, args })
      return { id: `${op}-id` }
    })
  const prisma = {
    auditLog: {
      create: vi.fn(async ({ data }: { data: { action: string; metadata: unknown } }) => {
        db.audit.push(data)
        return data
      }),
    },
    contract: {
      findFirstOrThrow: vi.fn(async () => {
        if (!db.contract) throw new Error("not found")
        return db.contract
      }),
      update: write("contract.update"),
    },
    contractCapitalLineItem: {
      deleteMany: write("item.deleteMany"),
      update: write("item.update"),
      create: write("item.create"),
    },
    contractAmortizationSchedule: {
      deleteMany: write("schedule.deleteMany"),
      createMany: write("schedule.createMany"),
    },
    $executeRaw: vi.fn(async () => {
      db.writes.push({ op: "lock", inTransaction: db.inTransaction > 0, args: null })
      return 1
    }),
    $transaction: async <T,>(fn: (tx: unknown) => Promise<T>) => {
      db.inTransaction += 1
      try {
        return await fn(prisma)
      } finally {
        db.inTransaction -= 1
      }
    },
  }
  return { prisma }
})

vi.mock("@/lib/actions/auth", () => ({
  requireFacility: mocks.requireFacility,
  requireAuth: vi.fn(),
}))
vi.mock("@/lib/actions/auth-permissions", () => ({
  requireCanMutate: mocks.requireCanMutate,
}))
vi.mock("@/lib/actions/analytics/_cache", () => ({
  invalidateContractAnalytics: vi.fn(async () => {}),
}))
vi.mock("@/lib/contracts/recompute/after-cog-change", () => ({
  recomputeAccrualsAfterCogChange: mocks.recomputeAccruals,
  accrualRecomputeWarnings: (r: { failures: unknown[] }) => r.failures,
}))

import { saveContractCapitalItems } from "@/lib/actions/contracts/capital-line-items"

const MAKO = [80029, 100000, 120000, 140000, 160000, 183266]
const makoRows = MAKO.map((amortizationDue, i) => ({ periodNumber: i + 1, amortizationDue }))

const storedItem = {
  id: "li-1",
  description: "MAKO",
  itemNumber: null,
  serialNumber: null,
  contractTotal: 783295,
  initialSales: 0,
  interestRate: 0,
  termMonths: 72,
  paymentType: "variable",
  paymentCadence: "annual",
}

const itemInput = (over: Record<string, unknown> = {}) => ({
  id: "li-1",
  description: "MAKO",
  itemNumber: null,
  serialNumber: null,
  contractTotal: 783295,
  initialSales: 0,
  interestRate: 0,
  termMonths: 72,
  paymentType: "variable" as const,
  paymentCadence: "annual" as const,
  ...over,
})

function contract(over: Record<string, unknown> = {}) {
  return {
    id: "c-1",
    name: "MAKO",
    vendorId: "v-1",
    additionalVendorIds: [],
    facilityId: "fac-1",
    contractType: "capital",
    amortizationShape: "symmetrical",
    contractFacilities: [],
    capitalLineItems: [storedItem],
    amortizationRows: [],
    ...over,
  }
}

function writesOtherThanLock() {
  return db.writes.filter((w) => w.op !== "lock")
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, "error").mockImplementation(() => undefined)
  db.contract = contract()
  db.writes = []
  db.audit = []
  mocks.requireFacility.mockResolvedValue({ facility: { id: "fac-1" }, user: { id: "u-1" } })
  mocks.requireCanMutate.mockResolvedValue(undefined)
  mocks.recomputeAccruals.mockResolvedValue({ failures: [] })
})

describe("saveContractCapitalItems", () => {
  it("writes the items and the per-period schedule in one transaction", async () => {
    const result = await saveContractCapitalItems("c-1", {
      items: [itemInput()],
      schedule: { rows: makoRows },
    })
    expect(result).toEqual({ ok: true, data: { shape: "custom", recomputeFailures: [] } })
    expect(db.writes.filter((w) => w.op !== "lock").map((w) => w.op)).toEqual([
      "item.update",
      "schedule.deleteMany",
      "schedule.createMany",
      "contract.update",
    ])
    expect(db.writes.every((w) => w.inTransaction)).toBe(true)
    expect(db.audit.map((a) => a.action)).toEqual([
      "contract.capital_items_updated",
      "contract.capital_schedule_updated",
    ])
    expect(db.writes[0]!.op).toBe("lock")
  })

  it("returns the refusal and writes nothing when a rate change breaks the per-period amounts", async () => {
    const result = await saveContractCapitalItems("c-1", {
      items: [itemInput({ interestRate: 0.06 })],
      schedule: { rows: makoRows },
    })
    expect(result).toMatchObject({ ok: false, error: expect.stringMatching(/Capital schedule not saved/) })
    expect(writesOtherThanLock()).toEqual([])
    expect(db.audit).toEqual([])
  })

  it("refuses an item change that breaks a stored custom schedule it was not sent", async () => {
    db.contract = contract({ amortizationShape: "custom", amortizationRows: makoRows })
    const result = await saveContractCapitalItems("c-1", {
      items: [itemInput({ contractTotal: 900000 })],
      schedule: null,
    })
    expect(result).toMatchObject({ ok: false, error: expect.stringMatching(/unpaid|financed/) })
    expect(writesOtherThanLock()).toEqual([])
  })

  it("keeps a stored custom schedule when the item's schedule terms did not change", async () => {
    db.contract = contract({ amortizationShape: "custom", amortizationRows: makoRows })
    const result = await saveContractCapitalItems("c-1", {
      items: [itemInput({ description: "MAKO arm" })],
      schedule: null,
    })
    expect(result).toEqual({ ok: true, data: { shape: "custom", recomputeFailures: [] } })
    expect(db.writes.filter((w) => w.op !== "lock").map((w) => w.op)).toEqual(["item.update"])
  })

  it("deletes removed items, creates new ones and resets a cleared schedule to the even split", async () => {
    db.contract = contract({ amortizationShape: "custom", amortizationRows: makoRows })
    const result = await saveContractCapitalItems("c-1", {
      items: [itemInput({ id: undefined, paymentType: "fixed" })],
      schedule: { rows: [] },
    })
    expect(result).toEqual({ ok: true, data: { shape: "symmetrical", recomputeFailures: [] } })
    expect(db.writes.filter((w) => w.op !== "lock").map((w) => w.op)).toEqual([
      "item.deleteMany",
      "item.create",
      "schedule.deleteMany",
      "contract.update",
    ])
    expect(db.writes.find((w) => w.op === "item.deleteMany")!.args).toEqual({ where: { id: { in: ["li-1"] }, contractId: "c-1" } })
  })

  it("refuses an item id that is not on the contract", async () => {
    const result = await saveContractCapitalItems("c-1", {
      items: [itemInput({ id: "li-other" })],
      schedule: null,
    })
    expect(result).toMatchObject({ ok: false, error: expect.stringMatching(/no longer exists/) })
    expect(writesOtherThanLock()).toEqual([])
  })

  it("returns the read-only refusal instead of throwing", async () => {
    mocks.requireCanMutate.mockRejectedValue(new Error("Read-only access"))
    const result = await saveContractCapitalItems("c-1", { items: [itemInput()], schedule: null })
    expect(result).toMatchObject({ ok: false, error: "Read-only access" })
    expect(writesOtherThanLock()).toEqual([])
  })

  it("keeps the stored items when the form sends none, as a save before the items loaded would", async () => {
    const result = await saveContractCapitalItems("c-1", { items: [], schedule: null })
    expect(result).toMatchObject({ ok: false, error: expect.stringMatching(/stored items were kept/) })
    expect(writesOtherThanLock()).toEqual([])
  })

  it("refuses capital items on a contract that is not capital or tie-in", async () => {
    db.contract = contract({ contractType: "usage" })
    const result = await saveContractCapitalItems("c-1", { items: [itemInput()], schedule: null })
    expect(result).toMatchObject({ ok: false, error: expect.stringMatching(/only on a capital or tie-in/) })
    expect(writesOtherThanLock()).toEqual([])
  })

  it("treats a rate rounded to two decimal places of a percent as unchanged for a stored schedule", async () => {
    db.contract = contract({
      amortizationShape: "custom",
      amortizationRows: makoRows,
      capitalLineItems: [{ ...storedItem, interestRate: 0.000049 }],
    })
    const result = await saveContractCapitalItems("c-1", {
      items: [itemInput({ interestRate: 0 })],
      schedule: null,
    })
    expect(result).toEqual({ ok: true, data: { shape: "custom", recomputeFailures: [] } })
    expect(writesOtherThanLock().map((w) => w.op)).toEqual(["item.update"])
  })
})
