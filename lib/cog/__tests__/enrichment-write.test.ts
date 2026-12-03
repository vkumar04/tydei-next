import { describe, it, expect, vi } from "vitest"
import { Prisma } from "@/lib/generated/prisma/client"
import {
  enrichmentChanged,
  enrichmentUpdateSql,
  toCents,
  writeCogEnrichment,
  type CogEnrichmentWrite,
} from "@/lib/cog/enrichment-write"

const base = {
  matchStatus: "price_variance" as const,
  contractId: "c-1",
  contractPrice: 160,
  isOnContract: true,
  savingsAmount: null,
  variancePercent: 15,
  uomMismatch: false,
  savingsSuppressedReason: null,
}

function row(id: string): CogEnrichmentWrite {
  return { id, ...base, fillCategory: null }
}

describe("toCents", () => {
  it("rounds a float the way Postgres casts float8 to numeric(…,2)", () => {
    expect(toCents(((798.76 - 160) / 160) * 100)).toBe("399.23")
    expect(toCents(0.1 + 0.2)).toBe("0.30")
    expect(toCents(-2.345)).toBe("-2.35")
  })

  it("passes Decimal and null through", () => {
    expect(toCents(new Prisma.Decimal("12.5"))).toBe("12.50")
    expect(toCents(null)).toBeNull()
    expect(toCents(undefined)).toBeNull()
  })
})

describe("enrichmentChanged", () => {
  it("treats a stored Decimal equal to the computed float at cents as unchanged", () => {
    expect(
      enrichmentChanged(
        { ...base, contractPrice: new Prisma.Decimal("160.00"), variancePercent: new Prisma.Decimal("15.00") },
        base,
      ),
    ).toBe(false)
  })

  it("flags any differing column", () => {
    expect(enrichmentChanged({ ...base, matchStatus: "on_contract" }, base)).toBe(true)
    expect(enrichmentChanged({ ...base, contractId: null }, base)).toBe(true)
    expect(enrichmentChanged({ ...base, uomMismatch: true }, base)).toBe(true)
    expect(enrichmentChanged({ ...base, savingsSuppressedReason: "exceeds_spend" }, base)).toBe(true)
    expect(
      enrichmentChanged(base, { ...base, savingsSuppressedReason: "exceeds_spend" }),
    ).toBe(true)
    expect(enrichmentChanged({ ...base, savingsAmount: 0 }, base)).toBe(true)
    expect(enrichmentChanged({ ...base, variancePercent: 15.01 }, base)).toBe(true)
  })

  it("flags rows whose current columns were not loaded", () => {
    expect(enrichmentChanged({ matchStatus: base.matchStatus }, base)).toBe(true)
  })
})

describe("writeCogEnrichment", () => {
  it("emits one parameterised UPDATE … FROM (VALUES …) per chunk", async () => {
    const calls: Prisma.Sql[] = []
    const db = {
      $executeRaw: vi.fn(async (sql: Prisma.Sql) => {
        calls.push(sql)
        return sql.values.length / 10
      }),
    }
    const rows = Array.from({ length: 5 }, (_, i) => row(`r-${i}`))
    // @ts-expect-error
    const written = await writeCogEnrichment(db, "cog_record", rows, 2)
    expect(written).toBe(5)
    expect(calls.map((c) => c.values.length / 10)).toEqual([2, 2, 1])
    expect(calls[0]!.values.slice(0, 10)).toEqual([
      "r-0",
      "price_variance",
      "c-1",
      "160.00",
      true,
      null,
      "15.00",
      false,
      null,
      null,
    ])
  })

  it("does nothing for an empty change set", async () => {
    const db = { $executeRaw: vi.fn() }
    // @ts-expect-error
    expect(await writeCogEnrichment(db, "vendor_cog_record", [])).toBe(0)
    expect(db.$executeRaw).not.toHaveBeenCalled()
  })

  it("targets only the requested table and keeps the category unless filling it", () => {
    const sql = enrichmentUpdateSql("vendor_cog_record", [row("r-1")]).sql
    expect(sql).toContain(`UPDATE "vendor_cog_record" AS t`)
    expect(sql).not.toContain(`"cog_record"`)
    expect(sql).toContain(`COALESCE(v.fill_category, t."category")`)
    expect(sql).toContain(`"savingsSuppressedReason" = v.savings_suppressed_reason`)
  })
})

describe("writeCogEnrichment row order", () => {
  it("writes rows in id order so concurrent writers lock in the same order", async () => {
    const batches: string[][] = []
    const db = {
      $executeRaw: async (sql: { values: unknown[] }) => {
        batches.push(sql.values.filter((v): v is string => typeof v === "string" && v.startsWith("row-")))
        return 0
      },
    }
    await writeCogEnrichment(
      db as unknown as Parameters<typeof writeCogEnrichment>[0],
      "cog_record",
      ["row-c", "row-a", "row-b"].map(row),
      2,
    )
    expect(batches.flat()).toEqual(["row-a", "row-b", "row-c"])
  })
})
