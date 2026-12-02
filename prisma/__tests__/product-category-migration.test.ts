import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"

const SQL = readFileSync(
  join(
    import.meta.dirname,
    "..",
    "migrations",
    "20261204091000_product_category_facility_scope",
    "migration.sql",
  ),
  "utf8",
)

describe("product_category facility-scope migration (static)", () => {
  it("repoints every inbound reference before deleting duplicates, then builds the unique index", () => {
    const at = (needle: string) => {
      const i = SQL.indexOf(needle)
      expect(i).toBeGreaterThan(-1)
      return i
    }
    const del = at(`DELETE FROM "product_category"`)
    expect(at(`UPDATE "contract" c`)).toBeLessThan(del)
    expect(at(`UPDATE "contract_product_category" cpc`)).toBeLessThan(del)
    expect(at(`UPDATE "product_category" pc`)).toBeLessThan(del)
    expect(del).toBeLessThan(at(`CREATE UNIQUE INDEX "product_category_facilityId_name_key"`))
    expect(SQL).toMatch(/lower\(btrim\("name"\)\)\) NULLS NOT DISTINCT/)
  })

  it("covers every foreign key that references ProductCategory in schema.prisma", () => {
    const schema = readFileSync(join(import.meta.dirname, "..", "schema.prisma"), "utf8")
    const refs: string[] = []
    for (const m of schema.matchAll(/^model\s+(\w+)\s*\{([\s\S]*?)\n\}/gm)) {
      for (const line of m[2].split("\n")) {
        const f = line.trim().match(/^\w+\s+ProductCategory\??\s+@relation\(([^)]*)\)/)
        const fields = f?.[1].match(/fields:\s*\[(\w+)\]/)
        if (fields) refs.push(`${m[1]}.${fields[1]}`)
      }
    }
    expect(refs.sort()).toEqual([
      "Contract.productCategoryId",
      "ContractProductCategory.productCategoryId",
      "ProductCategory.parentId",
    ])
  })
})
