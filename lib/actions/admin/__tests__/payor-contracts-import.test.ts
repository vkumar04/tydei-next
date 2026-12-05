import { describe, it, expect, vi, beforeEach } from "vitest"

let storedCptRates: unknown[] = []
let lastUpdateData: { cptRates?: unknown } | null = null
let lockTaken = false
const callOrder: string[] = []

const queryRaw = vi.fn(async () => {
  lockTaken = true
  callOrder.push("lock")
  return []
})
const findFirst = vi.fn(async () => {
  callOrder.push("read")
  return { id: "pc-1", facilityId: "fac-1", cptRates: storedCptRates }
})
const update = vi.fn(
  async (args: { where: { id: string }; data: { cptRates?: unknown } }) => {
    callOrder.push("write")
    lastUpdateData = args.data
    return { id: args.where.id, ...args.data }
  },
)
const transaction = vi.fn(
  async (fn: (tx: unknown) => Promise<unknown>) =>
    fn({ $queryRaw: queryRaw, payorContract: { findFirst, update } }),
)
const logAuditMock = vi.fn(async () => undefined)

vi.mock("@/lib/db", () => ({
  prisma: {
    $transaction: (fn: (tx: unknown) => Promise<unknown>) => transaction(fn),
    payorContract: {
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
  requireAdmin: vi.fn(async () => ({ user: { id: "admin-1" } })),
}))

vi.mock("@/lib/audit", () => ({
  logAudit: (...args: unknown[]) => logAuditMock(...(args as [])),
}))

import { importCPTRates } from "@/lib/actions/admin/payor-contracts"

function persisted(): Array<Record<string, unknown>> {
  return (lastUpdateData?.cptRates ?? []) as Array<Record<string, unknown>>
}

describe("importCPTRates", () => {
  beforeEach(() => {
    storedCptRates = []
    lastUpdateData = null
    lockTaken = false
    callOrder.length = 0
    update.mockClear()
    logAuditMock.mockClear()
  })

  it("drops a malformed row (missing cpt/cptCode) and persists only valid rows", async () => {
    const result = await importCPTRates("pc-1", [
      { cptCode: "29881", rate: 1200, description: "Knee scope" },
      { rate: 999 },
    ])
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.data.imported).toBe(1)
    expect(result.data.skipped).toBe(1)
    expect(persisted()).toHaveLength(1)
    expect(persisted()[0]?.cptCode).toBe("29881")
  })

  it("drops a row with a non-finite / non-number rate", async () => {
    const result = await importCPTRates("pc-1", [
      { cptCode: "29881", rate: 1200 },
      { cptCode: "27447", rate: Number.NaN },
      { cptCode: "27448", rate: "free" },
    ])
    expect(result.ok && result.data.imported).toBe(1)
    expect(result.ok && result.data.skipped).toBe(2)
  })

  it("accepts the legacy {cpt} shape and stores it as cptCode", async () => {
    const result = await importCPTRates("pc-1", [{ cpt: "12345", rate: 500 }])
    expect(result.ok && result.data.imported).toBe(1)
    expect(persisted()[0]).toEqual({ cptCode: "12345", rate: 500 })
  })

  it("appends rows for new CPT codes", async () => {
    storedCptRates = [{ cptCode: "10000", rate: 100 }]
    const result = await importCPTRates("pc-1", [{ cptCode: "20000", rate: 200 }])
    expect(persisted()).toHaveLength(2)
    expect(result.ok && result.data).toMatchObject({ added: 1, replaced: 0, total: 2 })
  })

  it("replaces the stored rate for the same CPT instead of appending a duplicate", async () => {
    storedCptRates = [
      { cptCode: "29881", rate: 1000 },
      { cpt: "27447", rate: 9000 },
    ]
    const result = await importCPTRates("pc-1", [
      { cptCode: "29881", rate: 1250 },
      { cptCode: "27447", rate: 9500 },
    ])
    expect(persisted()).toEqual([
      { cptCode: "29881", rate: 1250 },
      { cptCode: "27447", rate: 9500 },
    ])
    expect(result.ok && result.data).toMatchObject({ added: 0, replaced: 2, total: 2 })
  })

  it("keeps a separate row per effective date for the same CPT", async () => {
    storedCptRates = [{ cptCode: "22552", rate: 11164, effectiveDate: "2023-06-01" }]
    await importCPTRates("pc-1", [
      { cptCode: "22552", rate: 11490, effectiveDate: "2024-06-01" },
      { cptCode: "22552", rate: 11200, effectiveDate: "2023-06-01" },
    ])
    expect(persisted()).toEqual([
      { cptCode: "22552", rate: 11200, effectiveDate: "2023-06-01" },
      { cptCode: "22552", rate: 11490, effectiveDate: "2024-06-01" },
    ])
  })

  it("dedupes repeats inside one upload — the last row wins", async () => {
    const result = await importCPTRates("pc-1", [
      { cptCode: "29881", rate: 1 },
      { cptCode: "29881", rate: 2 },
    ])
    expect(persisted()).toEqual([{ cptCode: "29881", rate: 2 }])
    expect(result.ok && result.data.imported).toBe(1)
  })

  it("locks the row, reads and writes inside one transaction", async () => {
    await importCPTRates("pc-1", [{ cptCode: "29881", rate: 1 }])
    expect(transaction).toHaveBeenCalled()
    expect(lockTaken).toBe(true)
    expect(callOrder).toEqual(["lock", "read", "write"])
  })

  it("writes an audit row describing the import", async () => {
    storedCptRates = [{ cptCode: "29881", rate: 1000 }]
    await importCPTRates("pc-1", [
      { cptCode: "29881", rate: 1250 },
      { cptCode: "29882", rate: 10 },
      { rate: 3 },
    ])
    expect(logAuditMock).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "payor_contract.rates_imported",
        entityId: "pc-1",
        metadata: expect.objectContaining({
          received: 3,
          skipped: 1,
          added: 1,
          replaced: 1,
          total: 2,
        }),
      }),
    )
  })

  it("records the rows the file preview skipped and the duplicate keys it collapsed", async () => {
    storedCptRates = []
    await importCPTRates("pc-1", [{ cptCode: "29881", rate: 1250 }], {
      skippedInFile: 4,
      duplicateKeysInFile: 2,
    })
    expect(logAuditMock).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "payor_contract.rates_imported",
        metadata: expect.objectContaining({ skipped: 0, skippedInFile: 4, duplicateKeysInFile: 2 }),
      }),
    )
  })

  it("refuses malformed file stats without writing", async () => {
    const result = await importCPTRates("pc-1", [{ cptCode: "29881", rate: 1250 }], {
      skippedInFile: -1,
      duplicateKeysInFile: 0,
    })
    expect(result.ok).toBe(false)
    expect(logAuditMock).not.toHaveBeenCalled()
  })

  it("returns a readable error for a non-array payload and never writes", async () => {
    const result = await importCPTRates("pc-1", "not-an-array")
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error).toMatch(/must be an array/)
    expect(update).not.toHaveBeenCalled()
  })

  it("refuses more than 5,000 rows and drops rates above the $1M ceiling", async () => {
    const tooMany = Array.from({ length: 5001 }, (_, i) => ({ cptCode: String(10000 + i), rate: 1 }))
    const refused = await importCPTRates("pc-1", tooMany)
    expect(refused).toMatchObject({ ok: false, error: expect.stringMatching(/at most 5,000/) })
    expect(update).not.toHaveBeenCalled()

    const result = await importCPTRates("pc-1", [
      { cptCode: "29881", rate: 1200 },
      { cptCode: "29882", rate: 1_000_001 },
    ])
    expect(result).toMatchObject({ ok: true, data: { imported: 1, skipped: 1 } })
  })
})
