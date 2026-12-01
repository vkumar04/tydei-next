import { describe, it, expect, vi, beforeEach } from "vitest"
import type { Prisma } from "@/lib/generated/prisma/client"

const mocks = vi.hoisted(() => ({
  findMany: vi.fn(async (_args: unknown) => [] as { id: string }[]),
  queryRaw: vi.fn(async (_sql: unknown) => [] as { id: string }[]),
}))

vi.mock("@/lib/db", () => ({
  prisma: {
    pricingFile: { findMany: mocks.findMany },
    $queryRaw: (strings: TemplateStringsArray, ...values: unknown[]) =>
      mocks.queryRaw({ strings, values }),
  },
}))

import { findVisiblePricingFiles } from "@/lib/divisions/visible-pricing-items"

function sqlText(call: unknown): string {
  const { strings, values } = call as { strings: TemplateStringsArray; values: unknown[] }
  return strings
    .map((s, i) => {
      const v = values[i] as Prisma.Sql | string | number | undefined
      if (v === undefined) return s
      if (typeof v === "object" && v !== null && "sql" in v) return s + v.sql
      return s + "?"
    })
    .join("")
}

describe("findVisiblePricingFiles", () => {
  beforeEach(() => {
    mocks.findMany.mockClear()
    mocks.queryRaw.mockClear()
  })

  it("unrestricted callers read the vendor's pricing file with the limit applied in the query", async () => {
    await findVisiblePricingFiles({ vendorId: "v1", divisionIds: undefined, facilityId: "f1", limit: 30 })
    expect(mocks.queryRaw).not.toHaveBeenCalled()
    expect(mocks.findMany).toHaveBeenCalledWith({
      where: { AND: [{ vendorId: "v1" }, { facilityId: "f1" }] },
      take: 30,
      orderBy: [{ productDescription: "asc" }, { id: "asc" }],
    })
  })

  it("restricted callers filter by division inside one SQL query before the LIMIT", async () => {
    await findVisiblePricingFiles({ vendorId: "v1", divisionIds: ["d1"], facilityId: "f1", limit: 30 })
    expect(mocks.queryRaw).toHaveBeenCalledTimes(1)
    const text = sqlText(mocks.queryRaw.mock.calls[0][0])
    expect(text).toContain(`"c"."vendorDivisionId" IS NULL`)
    expect(text).toContain("regexp_replace")
    expect(text).toContain("LIMIT")
    expect(text.match(/\bOR\b/g)?.length ?? 0).toBeLessThan(8)
    expect(mocks.findMany).not.toHaveBeenCalled()
  })

  it("rejects non-string filters that would widen a Prisma predicate", async () => {
    const facilityId = { not: "" } as unknown as string
    expect(
      await findVisiblePricingFiles({ vendorId: "v1", divisionIds: undefined, facilityId, limit: 30 }),
    ).toEqual([])
    expect(mocks.findMany).not.toHaveBeenCalled()
  })
})
