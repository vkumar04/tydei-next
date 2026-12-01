import { describe, it, expect, vi } from "vitest"
import type { Prisma } from "@/lib/generated/prisma/client"
import {
  LONG_IMPORT_STATEMENT_TIMEOUT_MS,
  positiveIntFromEnv,
  raiseStatementTimeout,
} from "@/lib/db-statement-timeout"

describe("positiveIntFromEnv", () => {
  it("uses a positive integer from the env", () => {
    expect(positiveIntFromEnv("25", 15)).toBe(25)
  })

  it("falls back on missing, zero, negative, fractional or junk values", () => {
    for (const raw of [undefined, "", "0", "-3", "2.5", "abc"]) {
      expect(positiveIntFromEnv(raw, 15)).toBe(15)
    }
  })
})

describe("raiseStatementTimeout", () => {
  it("sets a transaction-local statement_timeout via set_config(…, true)", async () => {
    const calls: Array<{ sql: string; values: unknown[] }> = []
    const tx = {
      $executeRaw: vi.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
        calls.push({ sql: strings.join("?"), values })
        return 1
      }),
    } as unknown as Prisma.TransactionClient

    await raiseStatementTimeout(tx)
    await raiseStatementTimeout(tx, 45_000)

    expect(calls[0]!.sql).toBe("SELECT set_config('statement_timeout', ?, true)")
    expect(calls[0]!.values).toEqual([String(LONG_IMPORT_STATEMENT_TIMEOUT_MS)])
    expect(calls[1]!.values).toEqual(["45000"])
  })
})
