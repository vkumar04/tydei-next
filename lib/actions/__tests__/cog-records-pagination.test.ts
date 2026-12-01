import { describe, it, expect, vi, beforeEach } from "vitest"
import { cogFiltersSchema } from "@/lib/validators/cog-records"
import { cogRecordsOrderBy } from "@/lib/cog/cog-records-order-by"

type Row = { id: string; transactionDate: Date; vendorName: string | null }
type OrderBy = Record<string, "asc" | "desc">

let rows: Row[] = []

function compare(a: Row, b: Row, orderBy: OrderBy[]): number {
  for (const clause of orderBy) {
    const [field, dir] = Object.entries(clause)[0] as [keyof Row, "asc" | "desc"]
    const av = a[field]
    const bv = b[field]
    const an = av instanceof Date ? av.getTime() : av
    const bn = bv instanceof Date ? bv.getTime() : bv
    if (an === bn) continue
    if (an === null) return 1
    if (bn === null) return -1
    const cmp = an < bn ? -1 : 1
    return dir === "asc" ? cmp : -cmp
  }
  return 0
}

const findMany = vi.fn(
  async (args: { orderBy: OrderBy[]; skip: number; take: number }) => {
    const shuffled = [...rows].sort(() => Math.random() - 0.5)
    const sorted = shuffled.sort((a, b) => compare(a, b, args.orderBy))
    return sorted
      .slice(args.skip, args.skip + args.take)
      .map((r) => ({ ...r, vendor: null }))
  },
)

vi.mock("@/lib/db", () => ({
  prisma: {
    cOGRecord: {
      findMany: (args: Parameters<typeof findMany>[0]) => findMany(args),
      count: async () => rows.length,
    },
  },
}))

vi.mock("@/lib/actions/auth", () => ({
  requireFacility: async () => ({
    facility: { id: "fac-1" },
    user: { id: "user-1" },
  }),
}))

vi.mock("@/lib/serialize", () => ({
  serialize: <T,>(v: T) => v,
}))

import { getCOGRecords } from "@/lib/actions/cog-records"

beforeEach(() => {
  vi.clearAllMocks()
  const sameDay = new Date("2026-03-01")
  rows = Array.from({ length: 64 }, (_, i) => ({
    id: `cog-${String(i).padStart(3, "0")}`,
    transactionDate: sameDay,
    vendorName: i % 2 === 0 ? "Acme" : null,
  }))
})

describe("cogRecordsOrderBy", () => {
  it("defaults to transactionDate desc with an id tie-breaker", () => {
    expect(cogRecordsOrderBy(undefined, undefined)).toEqual([
      { transactionDate: "desc" },
      { id: "desc" },
    ])
  })

  it("appends id in the requested direction for every sortable column", () => {
    for (const column of cogFiltersSchema.shape.sortBy.unwrap().options) {
      expect(cogRecordsOrderBy(column, "asc")).toEqual([
        { [column]: "asc" },
        { id: "asc" },
      ])
      expect(cogRecordsOrderBy(column, undefined)).toEqual([
        { [column]: "desc" },
        { id: "desc" },
      ])
    }
  })
})

describe("cogFiltersSchema.sortBy", () => {
  it("accepts a sortable column", () => {
    expect(cogFiltersSchema.parse({ sortBy: "unitCost" }).sortBy).toBe("unitCost")
  })

  it("rejects arbitrary field names", () => {
    expect(cogFiltersSchema.safeParse({ sortBy: "facilityId" }).success).toBe(false)
    expect(cogFiltersSchema.safeParse({ sortBy: "vendor" }).success).toBe(false)
    expect(cogFiltersSchema.safeParse({ sortBy: "__proto__" }).success).toBe(false)
  })
})

describe("getCOGRecords pagination", () => {
  it("passes the id tie-breaker to Prisma", async () => {
    await getCOGRecords({ page: 1, pageSize: 20 })
    expect(findMany.mock.calls[0]![0].orderBy).toEqual([
      { transactionDate: "desc" },
      { id: "desc" },
    ])
  })

  it("pages through rows sharing one transactionDate without gaps or repeats", async () => {
    const seen: string[] = []
    for (let page = 1; page <= 4; page++) {
      const { records } = await getCOGRecords({ page, pageSize: 20 })
      seen.push(...records.map((r) => r.id))
    }
    expect(seen).toHaveLength(64)
    expect(new Set(seen).size).toBe(64)
  })

  it("stays stable when sorting by a nullable column", async () => {
    const seen: string[] = []
    for (let page = 1; page <= 4; page++) {
      const { records } = await getCOGRecords({
        page,
        pageSize: 20,
        sortBy: "vendorName",
        sortOrder: "asc",
      })
      seen.push(...records.map((r) => r.id))
    }
    expect(new Set(seen).size).toBe(64)
  })
})
