import { describe, expect, it } from "vitest"
import { readFileSync, readdirSync } from "node:fs"
import path from "node:path"

const SCHEMA = readFileSync(
  path.resolve(process.cwd(), "prisma/schema.prisma"),
  "utf8",
)

function vendorModel(): string {
  const start = SCHEMA.indexOf("model Vendor {")
  expect(start).toBeGreaterThan(-1)
  return SCHEMA.slice(start, SCHEMA.indexOf("\n}", start))
}

describe("Vendor.name uniqueness", () => {
  it("is declared @unique in the schema", () => {
    const nameLine = vendorModel()
      .split("\n")
      .find((l) => /^\s*name\s+String/.test(l))
    expect(nameLine).toBeDefined()
    expect(nameLine).toMatch(/@unique/)
  })

  it("has a committed migration creating the index", () => {
    const dir = path.resolve(process.cwd(), "prisma/migrations")
    const sql = readdirSync(dir)
      .filter((d) => d.includes("vendor_name_unique"))
      .map((d) => readFileSync(path.join(dir, d, "migration.sql"), "utf8"))
      .join("\n")
    expect(sql).toMatch(/CREATE UNIQUE INDEX .*vendor_name_key.* ON "vendor"\("name"\)/)
  })

  it("is a plain unique, not a functional index Prisma cannot track", () => {
    const dir = path.resolve(process.cwd(), "prisma/migrations")
    const statements = readdirSync(dir)
      .filter((d) => d.includes("vendor_name_unique"))
      .map((d) => readFileSync(path.join(dir, d, "migration.sql"), "utf8"))
      .join("\n")
      .split("\n")
      .filter((l) => !l.trimStart().startsWith("--"))
      .join("\n")
    expect(statements).not.toMatch(/lower\s*\(/i)
    expect(statements).toMatch(/CREATE UNIQUE INDEX/)
  })
})
