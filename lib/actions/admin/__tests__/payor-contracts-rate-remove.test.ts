import { describe, it, expect, vi, beforeEach } from "vitest"

let storedCptRates: unknown = []
let contractFound = true
let lastUpdate: { where: unknown; data: { cptRates?: unknown } } | null = null
const callOrder: string[] = []

const queryRaw = vi.fn(async () => {
  callOrder.push("lock")
  return []
})
const findFirst = vi.fn(async () => {
  callOrder.push("read")
  return contractFound ? { id: "pc-1", facilityId: "fac-1", cptRates: storedCptRates } : null
})
const update = vi.fn(async (args: { where: unknown; data: { cptRates?: unknown } }) => {
  callOrder.push("write")
  lastUpdate = args
  return {}
})
const logAuditMock = vi.fn(async () => undefined)
const requireAdminMock = vi.fn(async () => ({ user: { id: "admin-1" } }))

vi.mock("@/lib/db", () => ({
  prisma: {
    $transaction: (fn: (tx: unknown) => Promise<unknown>) =>
      fn({ $queryRaw: queryRaw, payorContract: { findFirst, update } }),
    payorContract: {
      findUniqueOrThrow: async () => ({
        id: "pc-1",
        payorName: "BCBS",
        payorType: "commercial",
        contractNumber: "C-1",
        status: "active",
        effectiveDate: new Date("2025-01-01T00:00:00Z"),
        expirationDate: new Date("2027-01-01T00:00:00Z"),
        cptRates: storedCptRates,
        grouperRates: [],
        multiProcedureRule: {},
        implantPassthrough: true,
        implantMarkup: 0,
        notes: null,
        facility: { name: "Lighthouse Surgical Center" },
      }),
      findFirst: () => {
        throw new Error("must read inside the transaction")
      },
      update: () => {
        throw new Error("must write inside the transaction")
      },
    },
  },
}))

vi.mock("@/lib/actions/auth", () => ({
  requireAdmin: () => requireAdminMock(),
}))

vi.mock("@/lib/audit", () => ({
  logAudit: (...args: unknown[]) => logAuditMock(...(args as [])),
}))

import {
  adminDeletePayorContractRate,
  getPayorContractDetail,
} from "@/lib/actions/admin/payor-contracts"
import { payorCptRateKey } from "@/lib/case-costing/payor-cpt-rates-merge"

function persisted(): unknown[] {
  return (lastUpdate?.data.cptRates ?? []) as unknown[]
}

describe("adminDeletePayorContractRate", () => {
  beforeEach(() => {
    storedCptRates = []
    contractFound = true
    lastUpdate = null
    callOrder.length = 0
    vi.clearAllMocks()
    requireAdminMock.mockImplementation(async () => ({ user: { id: "admin-1" } }))
  })

  it("removes only the rate with that key, under the row lock, and audits it", async () => {
    storedCptRates = [
      { cptCode: "29881", rate: 1200, effectiveDate: "2025-01-01" },
      { cptCode: "29881", rate: 1300, effectiveDate: "2026-01-01" },
      { cptCode: "27447", rate: 9000 },
    ]
    const key = payorCptRateKey({ cptCode: "29881", effectiveDate: "2025-01-01" })
    const result = await adminDeletePayorContractRate("pc-1", key)
    expect(result).toEqual({ ok: true, data: { removed: 1, total: 2 } })
    expect(callOrder).toEqual(["lock", "read", "write"])
    expect(lastUpdate?.where).toEqual({ id: "pc-1", facilityId: "fac-1" })
    expect(persisted()).toEqual([
      { cptCode: "29881", rate: 1300, effectiveDate: "2026-01-01" },
      { cptCode: "27447", rate: 9000 },
    ])
    expect(logAuditMock).toHaveBeenCalledWith({
      userId: "admin-1",
      action: "payor_contract.rate_removed",
      entityType: "payorContract",
      entityId: "pc-1",
      metadata: {
        source: "admin",
        facilityId: "fac-1",
        rateKey: key,
        removed: [{ cptCode: "29881", rate: 1200, effectiveDate: "2025-01-01" }],
        total: 2,
      },
    })
  })

  it("removes every stored row with the key, legacy shapes included", async () => {
    storedCptRates = [
      { cpt: "27447", rate: 9000, effectiveFrom: "2025-03-01T00:00:00.000Z" },
      { cptCode: "27447 ", rate: 9100, effectiveDate: "2025-03-01" },
      { cptCode: "27447", rate: 9500 },
    ]
    const key = payorCptRateKey({ cptCode: "27447", effectiveDate: "2025-03-01" })
    const result = await adminDeletePayorContractRate("pc-1", key)
    expect(result).toEqual({ ok: true, data: { removed: 2, total: 1 } })
    expect(persisted()).toEqual([{ cptCode: "27447", rate: 9500 }])
  })

  it("removes an undated rate without touching the dated ones", async () => {
    storedCptRates = [
      { cptCode: "29881", rate: 1000 },
      { cptCode: "29881", rate: 1200, effectiveDate: "2025-01-01" },
    ]
    const result = await adminDeletePayorContractRate("pc-1", payorCptRateKey({ cptCode: "29881" }))
    expect(result).toEqual({ ok: true, data: { removed: 1, total: 1 } })
    expect(persisted()).toEqual([{ cptCode: "29881", rate: 1200, effectiveDate: "2025-01-01" }])
  })

  it("refuses a key that is not on the contract and writes nothing", async () => {
    storedCptRates = [{ cptCode: "29881", rate: 1000 }]
    const result = await adminDeletePayorContractRate("pc-1", "99999|")
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error).toMatch(/no longer on this contract/)
    expect(update).not.toHaveBeenCalled()
    expect(logAuditMock).not.toHaveBeenCalled()
  })

  it("refuses a malformed or empty key before opening a transaction", async () => {
    for (const bad of ["", "   ", "29881", "|2025-01-01", "a|b|c"]) {
      const result = await adminDeletePayorContractRate("pc-1", bad)
      expect(result.ok).toBe(false)
    }
    expect(queryRaw).not.toHaveBeenCalled()
    expect(update).not.toHaveBeenCalled()
  })

  it("refuses a missing contract", async () => {
    contractFound = false
    const result = await adminDeletePayorContractRate("pc-1", "29881|")
    expect(result).toMatchObject({ ok: false, error: expect.stringMatching(/not found/) })
    expect(update).not.toHaveBeenCalled()
  })

  it("is admin-only", async () => {
    requireAdminMock.mockImplementation(async () => {
      throw new Error("Forbidden")
    })
    const result = await adminDeletePayorContractRate("pc-1", "29881|")
    expect(result.ok).toBe(false)
    expect(queryRaw).not.toHaveBeenCalled()
  })
})

describe("getPayorContractDetail rate rows", () => {
  beforeEach(() => {
    requireAdminMock.mockImplementation(async () => ({ user: { id: "admin-1" } }))
  })

  it("reads legacy cpt / effectiveFrom rows and carries the removal key of each", async () => {
    storedCptRates = [
      { cpt: "27447", description: "TKA", rate: 18500 },
      { cptCode: "29881", rate: 4800, effectiveFrom: "2025-03-01T00:00:00.000Z" },
      "junk",
    ]
    const detail = await getPayorContractDetail("pc-1")
    expect(detail.cptRates).toEqual([
      { cptCode: "27447", description: "TKA", rate: 18500, rateKey: "27447|" },
      { cptCode: "29881", rate: 4800, effectiveDate: "2025-03-01", rateKey: "29881|2025-03-01" },
    ])
  })
})
