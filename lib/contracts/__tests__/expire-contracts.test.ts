import { beforeEach, describe, expect, it, vi } from "vitest"
import { effectiveContractStatus, type StoredContractStatus } from "../lifecycle-status"

type Row = { id: string; status: StoredContractStatus; expirationDate: Date }

type UpdateManyArgs = {
  where: {
    status: StoredContractStatus | { in: StoredContractStatus[] }
    expirationDate: { lte?: Date; gt?: Date }
  }
  data: { status: StoredContractStatus }
}

let rows: Row[] = []
const transactionCalls = vi.fn()

function matches(row: Row, where: UpdateManyArgs["where"]): boolean {
  const statusOk =
    typeof where.status === "string"
      ? row.status === where.status
      : where.status.in.includes(row.status)
  const { lte, gt } = where.expirationDate
  const t = row.expirationDate.getTime()
  return (
    statusOk &&
    (lte === undefined || t <= lte.getTime()) &&
    (gt === undefined || t > gt.getTime())
  )
}

const updateMany = vi.fn(async ({ where, data }: UpdateManyArgs) => {
  let count = 0
  for (const row of rows) {
    if (matches(row, where)) {
      row.status = data.status
      count++
    }
  }
  return { count }
})

vi.mock("@/lib/db", () => {
  const tx = { contract: { updateMany: (args: UpdateManyArgs) => updateMany(args) } }
  return {
    prisma: {
      contract: {
        updateMany: () => {
          throw new Error("updateMany must run inside $transaction")
        },
      },
      $transaction: async (fn: (client: typeof tx) => Promise<unknown>) => {
        transactionCalls()
        return fn(tx)
      },
    },
  }
})

import { expireContracts } from "../expire-contracts"

const NOW = new Date("2026-12-01T08:00:00.000Z")
const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`)

beforeEach(() => {
  vi.clearAllMocks()
  rows = []
})

describe("expireContracts", () => {
  it("issues the three updateManys in one transaction with the lifecycle boundaries", async () => {
    await expireContracts(NOW)

    expect(transactionCalls).toHaveBeenCalledTimes(1)
    expect(updateMany).toHaveBeenCalledTimes(3)
    expect(updateMany).toHaveBeenCalledWith({
      where: {
        status: "expiring",
        expirationDate: { gt: new Date("2027-03-01T08:00:00.000Z") },
      },
      data: { status: "active" },
    })
    expect(updateMany).toHaveBeenCalledWith({
      where: {
        status: { in: ["active", "expiring"] },
        expirationDate: { lte: new Date("2026-11-30T08:00:00.000Z") },
      },
      data: { status: "expired" },
    })
    expect(updateMany).toHaveBeenCalledWith({
      where: {
        status: "active",
        expirationDate: {
          gt: new Date("2026-11-30T08:00:00.000Z"),
          lte: new Date("2027-03-01T08:00:00.000Z"),
        },
      },
      data: { status: "expiring" },
    })
  })

  it("moves boundary contracts to the status the display classifier derives", async () => {
    rows = [
      { id: "lapsed-yesterday", status: "active", expirationDate: day("2026-11-30") },
      { id: "lapsed-long-ago", status: "active", expirationDate: day("2025-06-30") },
      { id: "expiring-lapsed", status: "expiring", expirationDate: day("2026-11-15") },
      { id: "ends-today", status: "active", expirationDate: day("2026-12-01") },
      { id: "window-last-day", status: "active", expirationDate: day("2027-03-01") },
      { id: "outside-window", status: "active", expirationDate: day("2027-03-02") },
      { id: "already-expiring", status: "expiring", expirationDate: day("2027-01-15") },
      { id: "expiring-extended", status: "expiring", expirationDate: day("2027-09-30") },
      { id: "evergreen", status: "active", expirationDate: day("9999-12-31") },
      { id: "already-expired", status: "expired", expirationDate: day("2024-01-01") },
      { id: "draft-lapsed", status: "draft", expirationDate: day("2025-01-01") },
      { id: "pending-lapsed", status: "pending", expirationDate: day("2025-01-01") },
      { id: "pending-in-window", status: "pending", expirationDate: day("2027-01-01") },
    ]
    const expected = new Map(
      rows.map((r) => [r.id, effectiveContractStatus(r, NOW)] as const),
    )

    const result = await expireContracts(NOW)

    expect(result).toEqual({ expiring: 2, expired: 3, reactivated: 1 })
    expect(Object.fromEntries(rows.map((r) => [r.id, r.status]))).toEqual({
      "lapsed-yesterday": "expired",
      "lapsed-long-ago": "expired",
      "expiring-lapsed": "expired",
      "ends-today": "expiring",
      "window-last-day": "expiring",
      "outside-window": "active",
      "already-expiring": "expiring",
      "expiring-extended": "active",
      evergreen: "active",
      "already-expired": "expired",
      "draft-lapsed": "draft",
      "pending-lapsed": "pending",
      "pending-in-window": "pending",
    })
    for (const r of rows) expect(r.status, `${r.id}`).toBe(expected.get(r.id))
  })

  it("is idempotent on a second run", async () => {
    rows = [
      { id: "a", status: "active", expirationDate: day("2026-11-30") },
      { id: "b", status: "active", expirationDate: day("2027-01-01") },
    ]
    await expireContracts(NOW)
    expect(await expireContracts(NOW)).toEqual({ expiring: 0, expired: 0, reactivated: 0 })
  })
})
