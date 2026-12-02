import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { cogRecordWhere, hasCogFilters } from "../cog-record-filter"

const ROOT = join(__dirname, "..", "..", "..")
const ACTION = join(ROOT, "lib/actions/cog-records.ts")
const EXPORT_ROUTE = join(ROOT, "app/api/cog/export/route.ts")
const TABLE = join(ROOT, "components/facility/cog/cog-records-table.tsx")

const conditions = (w: ReturnType<typeof cogRecordWhere>) =>
  (w.AND ?? []) as Record<string, unknown>[]

describe("cogRecordWhere", () => {
  it("always binds facilityId as the first condition", () => {
    expect(conditions(cogRecordWhere("fac_1"))[0]).toEqual({ facilityId: "fac_1" })
  })

  it("searches description, inventory number AND vendor item number", () => {
    const or = conditions(cogRecordWhere("f", { search: "Stryker" })).find(
      (c) => "OR" in c,
    )?.OR as Record<string, unknown>[]

    expect(or).toHaveLength(3)
    expect(or.map((c) => Object.keys(c)[0]).sort()).toEqual([
      "inventoryDescription",
      "inventoryNumber",
      "vendorItemNo",
    ])
    for (const c of or) {
      expect(Object.values(c)[0]).toMatchObject({
        contains: "Stryker",
        mode: "insensitive",
      })
    }
  })

  it("trims search and ignores whitespace-only input", () => {
    expect(conditions(cogRecordWhere("f", { search: "  Mako  " })).some((c) => "OR" in c)).toBe(true)
    const or = conditions(cogRecordWhere("f", { search: " Mako " })).find((c) => "OR" in c)
      ?.OR as Record<string, unknown>[]
    expect(Object.values(or[0])[0]).toMatchObject({ contains: "Mako" })

    expect(conditions(cogRecordWhere("f", { search: "   " })).some((c) => "OR" in c)).toBe(false)
  })

  it("expands the variance_only convenience to both real statuses", () => {
    const c = conditions(cogRecordWhere("f", { matchStatus: "variance_only" })).find(
      (x) => "matchStatus" in x,
    )
    expect(c).toEqual({
      matchStatus: { in: ["off_contract_item", "price_variance"] },
    })
  })

  it("passes a literal status straight through", () => {
    const c = conditions(cogRecordWhere("f", { matchStatus: "on_contract" })).find(
      (x) => "matchStatus" in x,
    )
    expect(c).toEqual({ matchStatus: "on_contract" })
  })

  it("ignores an unrecognised status instead of querying it", () => {
    const w = cogRecordWhere("f", { matchStatus: "'; drop table--" })
    expect(conditions(w).some((c) => "matchStatus" in c)).toBe(false)
    expect(conditions(w)).toEqual([{ facilityId: "f" }])
  })

  it("ignores unparseable dates rather than producing an Invalid Date", () => {
    const w = cogRecordWhere("f", { dateFrom: "garbage", dateTo: "2026-01-31" })
    const dates = conditions(w).filter((c) => "transactionDate" in c)
    expect(dates).toHaveLength(1)
    expect(dates[0]).toEqual({ transactionDate: { lte: new Date("2026-01-31") } })
  })

  it("combines every filter as AND", () => {
    const w = cogRecordWhere("fac_1", {
      search: "Mako",
      vendorId: "v1",
      matchStatus: "price_variance",
      dateFrom: "2026-01-01",
      dateTo: "2026-06-30",
    })
    expect(conditions(w)).toHaveLength(6)
  })
})

describe("hasCogFilters", () => {
  it("counts search — the omission that produced the wrong empty state", () => {
    expect(hasCogFilters({ search: "Stryker" })).toBe(true)
  })

  it("ignores whitespace-only search", () => {
    expect(hasCogFilters({ search: "  " })).toBe(false)
  })

  it("is false with no filters", () => {
    expect(hasCogFilters()).toBe(false)
    expect(hasCogFilters({})).toBe(false)
  })

  it.each(["vendorId", "matchStatus", "dateFrom", "dateTo"] as const)(
    "counts %s",
    (key) => {
      expect(hasCogFilters({ [key]: "x" })).toBe(true)
    },
  )
})

describe("sources use the shared helper", () => {
  it.each([
    ["the list action", ACTION],
    ["the CSV export route", EXPORT_ROUTE],
  ])("%s builds its where from cogRecordWhere", (_label, file) => {
    const src = readFileSync(file, "utf8")
    expect(src).toContain("cogRecordWhere")
    expect(src).toMatch(/from ["']@\/lib\/contracts\/cog-record-filter["']/)
  })

  it("neither source hand-rolls the search OR clause", () => {
    for (const file of [ACTION, EXPORT_ROUTE]) {
      const src = readFileSync(file, "utf8")
      expect(src).not.toContain("inventoryDescription: { contains")
    }
  })

  it("the export route forwards search from the query string", () => {
    const src = readFileSync(EXPORT_ROUTE, "utf8")
    expect(src).toMatch(/search:\s*url\.searchParams\.get\(["']search["']\)/)
  })

  it("the table sends search to the export endpoint", () => {
    const src = readFileSync(TABLE, "utf8")
    expect(src).toMatch(/params\.set\(["']search["']/)
  })

  it("the table reports export scope from the server's own counts", () => {
    const src = readFileSync(TABLE, "utf8")
    expect(src).toContain("X-Rows-Exported")
    expect(src).toContain("X-Total-Matched")
  })

  it("the export names a truncated file so it cannot pass as complete", () => {
    const src = readFileSync(EXPORT_ROUTE, "utf8")
    expect(src).toMatch(/first-\$\{records\.length\}-of-\$\{matched\}/)
  })
})
