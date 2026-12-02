import { describe, expect, it } from "vitest"
import fs from "node:fs"
import path from "node:path"

const REPO_ROOT = path.resolve(__dirname, "../../..")
const ROOTS = ["lib", "app"]
const READ_OPS = [
  "findMany",
  "findFirst",
  "findFirstOrThrow",
  "findUnique",
  "findUniqueOrThrow",
  "count",
  "groupBy",
  "aggregate",
]
const CREATE_OPS = ["create", "createMany", "createManyAndReturn", "upsert"]
const SCOPE_HELPERS = /\b(categoryVisibleWhere|categoryEditableWhere|categoryAdminWhere)\s*\(/

const READ_ALLOWLIST: Record<string, string> = {
  "lib/categories/category-scope.ts": "defines the scope helpers and the vendor private-id check",
}
const CREATE_ALLOWLIST = new Set(["lib/categories/category-writes.ts"])

function walk(dir: string, out: string[]): void {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === "generated" || entry.name === "__tests__") continue
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) walk(full, out)
    else if (/\.(ts|tsx)$/.test(entry.name) && !/\.(test|spec)\.tsx?$/.test(entry.name)) out.push(full)
  }
}

function balancedArgs(text: string, openParen: number): string {
  let depth = 0
  for (let i = openParen; i < text.length; i++) {
    if (text[i] === "(") depth++
    else if (text[i] === ")" && --depth === 0) return text.slice(openParen + 1, i)
  }
  return text.slice(openParen + 1)
}

interface Site {
  file: string
  line: number
  op: string
  args: string
}

function sites(): Site[] {
  const files: string[] = []
  for (const r of ROOTS) walk(path.join(REPO_ROOT, r), files)
  const out: Site[] = []
  for (const abs of files) {
    const text = fs.readFileSync(abs, "utf8")
    const re = /\.productCategory\s*\.\s*(\w+)\s*\(/g
    for (let m = re.exec(text); m; m = re.exec(text)) {
      out.push({
        file: path.relative(REPO_ROOT, abs),
        line: text.slice(0, m.index).split("\n").length,
        op: m[1],
        args: balancedArgs(text, m.index + m[0].length - 1),
      })
    }
  }
  return out
}

describe("ProductCategory reads are facility-scoped", () => {
  const all = sites()

  it("finds the ProductCategory call sites it guards", () => {
    expect(all.filter((s) => READ_OPS.includes(s.op)).length).toBeGreaterThanOrEqual(10)
  })

  it("every ProductCategory read goes through a category scope helper", () => {
    const unscoped = all
      .filter((s) => READ_OPS.includes(s.op))
      .filter((s) => !(s.file in READ_ALLOWLIST))
      .filter((s) => !SCOPE_HELPERS.test(s.args))
      .map((s) => `${s.file}:${s.line} productCategory.${s.op}(${s.args.replace(/\s+/g, " ").slice(0, 100)})`)
    expect(
      unscoped,
      "A ProductCategory read must be scoped with categoryVisibleWhere(facilityId) (own + global), categoryEditableWhere(actor, id), or categoryAdminWhere() inside a requireAdmin action. Private categories belong to one facility and must never reach another tenant.",
    ).toEqual([])
  })

  it("categoryAdminWhere() is only used behind requireAdmin", () => {
    const leaks = all
      .filter((s) => /\bcategoryAdminWhere\s*\(/.test(s.args))
      .filter((s) => {
        const text = fs.readFileSync(path.join(REPO_ROOT, s.file), "utf8")
        return !/\brequireAdmin\s*\(/.test(text)
      })
      .map((s) => `${s.file}:${s.line}`)
    expect(leaks).toEqual([])
  })

  it("ProductCategory rows are only created by the canonical category writer", () => {
    const creators = all
      .filter((s) => CREATE_OPS.includes(s.op))
      .filter((s) => !CREATE_ALLOWLIST.has(s.file))
      .map((s) => `${s.file}:${s.line} productCategory.${s.op}`)
    expect(
      creators,
      "Create categories through createScopedCategory (lib/categories/category-writes.ts) so validation, canonical dedupe and facility scoping apply.",
    ).toEqual([])
  })

  it("the scope helpers are honest", async () => {
    const { categoryVisibleWhere } = await import("@/lib/categories/category-scope")
    expect(categoryVisibleWhere("f")).toEqual({ OR: [{ facilityId: "f" }, { facilityId: null }] })
    expect(categoryVisibleWhere(null)).toEqual({ facilityId: null })
  })
})

describe("pricing uploads never coin categories", () => {
  it("the new-contract pricing import does not call createCategory", () => {
    const text = fs.readFileSync(
      path.join(REPO_ROOT, "components/contracts/new-contract-client.tsx"),
      "utf8",
    )
    const start = text.indexOf("async function finalizePricingImport(")
    expect(start).toBeGreaterThan(-1)
    const body = text.slice(start, text.indexOf("\n  }\n", start))
    expect(body).not.toMatch(/\bcreateCategory\s*\(/)
  })
})
