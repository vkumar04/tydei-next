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
      return {}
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
    amortizationShape: "symmetrical",
    contractFacilities: [],
    capitalLineItems: [storedItem],
    amortizationRows: [],
    ...over,
  }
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
    expect(db.writes.map((w) => w.op)).toEqual([
      "item.update",
      "schedule.deleteMany",
      "schedule.createMany",
      "contract.update",
    ])
    expect(db.writes.every((w) => w.inTransaction)).toBe(true)
    expect(db.audit.map((a) => a.action)).toEqual(["contract.capital_schedule_updated"])
  })

  it("returns the refusal and writes nothing when a rate change breaks the per-period amounts", async () => {
    const result = await saveContractCapitalItems("c-1", {
      items: [itemInput({ interestRate: 0.06 })],
      schedule: { rows: makoRows },
    })
    expect(result).toMatchObject({ ok: false, error: expect.stringMatching(/Capital schedule not saved/) })
    expect(db.writes).toEqual([])
    expect(db.audit).toEqual([])
  })

  it("refuses an item change that breaks a stored custom schedule it was not sent", async () => {
    db.contract = contract({ amortizationShape: "custom", amortizationRows: makoRows })
    const result = await saveContractCapitalItems("c-1", {
      items: [itemInput({ contractTotal: 900000 })],
      schedule: null,
    })
    expect(result).toMatchObject({ ok: false, error: expect.stringMatching(/unpaid|financed/) })
    expect(db.writes).toEqual([])
  })

  it("keeps a stored custom schedule when the item's schedule terms did not change", async () => {
    db.contract = contract({ amortizationShape: "custom", amortizationRows: makoRows })
    const result = await saveContractCapitalItems("c-1", {
      items: [itemInput({ description: "MAKO arm" })],
      schedule: null,
    })
    expect(result).toEqual({ ok: true, data: { shape: "custom", recomputeFailures: [] } })
    expect(db.writes.map((w) => w.op)).toEqual(["item.update"])
  })

  it("deletes removed items, creates new ones and resets a cleared schedule to the even split", async () => {
    db.contract = contract({ amortizationShape: "custom", amortizationRows: makoRows })
    const result = await saveContractCapitalItems("c-1", {
      items: [itemInput({ id: undefined, paymentType: "fixed" })],
      schedule: { rows: [] },
    })
    expect(result).toEqual({ ok: true, data: { shape: "symmetrical", recomputeFailures: [] } })
    expect(db.writes.map((w) => w.op)).toEqual([
      "item.deleteMany",
      "item.create",
      "schedule.deleteMany",
      "contract.update",
    ])
    expect(db.writes[0]!.args).toEqual({ where: { id: { in: ["li-1"] }, contractId: "c-1" } })
  })

  it("refuses an item id that is not on the contract", async () => {
    const result = await saveContractCapitalItems("c-1", {
      items: [itemInput({ id: "li-other" })],
      schedule: null,
    })
    expect(result).toMatchObject({ ok: false, error: expect.stringMatching(/no longer exists/) })
    expect(db.writes).toEqual([])
  })

  it("returns the read-only refusal instead of throwing", async () => {
    mocks.requireCanMutate.mockRejectedValue(new Error("Read-only access"))
    const result = await saveContractCapitalItems("c-1", { items: [itemInput()], schedule: null })
    expect(result).toMatchObject({ ok: false, error: "Read-only access" })
    expect(db.writes).toEqual([])
  })
})
