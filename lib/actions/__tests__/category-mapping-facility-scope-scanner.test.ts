import { describe, it, expect } from "vitest"
import fs from "node:fs"
import path from "node:path"

const REPO_ROOT = path.resolve(__dirname, "../../..")
const ROOTS = ["lib", "app"]
const WRITE_OPS = new Set([
  "create",
  "createMany",
  "createManyAndReturn",
  "update",
  "updateMany",
  "updateManyAndReturn",
  "upsert",
  "delete",
  "deleteMany",
])
const HELPERS = ["upsertConfirmedCategoryMapping", "removeInverseCategoryMapping"]

function walk(dir: string, out: string[]): void {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === "generated" || entry.name === "__tests__") continue
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) walk(full, out)
    else if (/\.(ts|tsx)$/.test(entry.name) && !/\.(test|spec)\.tsx?$/.test(entry.name)) out.push(full)
  }
}

function sourceFiles(): string[] {
  const out: string[] = []
  for (const r of ROOTS) walk(path.join(REPO_ROOT, r), out)
  return out
}

function balancedArgs(text: string, openParen: number): string {
  let depth = 0
  for (let i = openParen; i < text.length; i++) {
    if (text[i] === "(") depth++
    else if (text[i] === ")" && --depth === 0) return text.slice(openParen + 1, i)
  }
  return text.slice(openParen + 1)
}

function enclosingFunction(text: string, index: number): string {
  const re = /^(?:export\s+)?(?:async\s+)?function\b/gm
  let start = 0
  let end = text.length
  for (let m = re.exec(text); m; m = re.exec(text)) {
    if (m.index <= index) start = m.index
    else {
      end = m.index
      break
    }
  }
  return text.slice(start, end)
}

interface Site {
  file: string
  op: string
  args: string
  fn: string
}

function opSites(): Site[] {
  const sites: Site[] = []
  for (const abs of sourceFiles()) {
    const text = fs.readFileSync(abs, "utf8")
    const re = /\.categoryMapping\s*\.\s*(\w+)\s*\(/g
    for (let m = re.exec(text); m; m = re.exec(text)) {
      const open = m.index + m[0].length - 1
      sites.push({
        file: path.relative(REPO_ROOT, abs),
        op: m[1],
        args: balancedArgs(text, open),
        fn: enclosingFunction(text, m.index),
      })
    }
  }
  return sites
}

function helperSites(): Site[] {
  const sites: Site[] = []
  for (const abs of sourceFiles()) {
    const rel = path.relative(REPO_ROOT, abs)
    if (rel === path.join("lib", "categories", "resolve.ts")) continue
    const text = fs.readFileSync(abs, "utf8")
    for (const helper of HELPERS) {
      const re = new RegExp(`(?<![\\w.])${helper}\\s*\\(`, "g")
      for (let m = re.exec(text); m; m = re.exec(text)) {
        const open = m.index + m[0].length - 1
        sites.push({ file: rel, op: helper, args: balancedArgs(text, open), fn: enclosingFunction(text, m.index) })
      }
    }
  }
  return sites
}

const passesGlobalScope = (args: string) =>
  /facilityId\s*:\s*null\b/.test(args) || /,\s*null\s*(,|$)/.test(args.trim())

describe("CategoryMapping facility scoping", () => {
  const ops = opSites()
  const helpers = helperSites()

  it("finds the CategoryMapping call sites it guards", () => {
    expect(ops.filter((s) => WRITE_OPS.has(s.op)).length).toBeGreaterThanOrEqual(4)
    expect(ops.filter((s) => !WRITE_OPS.has(s.op)).length).toBeGreaterThanOrEqual(4)
    expect(helpers.length).toBeGreaterThanOrEqual(4)
  })

  it("every CategoryMapping query names its facility scope", () => {
    const unscoped = ops
      .filter((s) => !/\bfacilityId\b|categoryMappingScopeWhere\s*\(/.test(s.args))
      .map((s) => `${s.file}: categoryMapping.${s.op}(${s.args.replace(/\s+/g, " ").slice(0, 120)})`)
    expect(unscoped).toEqual([])
  })

  it("global (facilityId: null) CategoryMapping writes only happen behind requireAdmin", () => {
    const leaks = [...ops.filter((s) => WRITE_OPS.has(s.op)), ...helpers]
      .filter((s) => s.file.startsWith("lib/actions/") || s.file.startsWith("app/"))
      .filter((s) => passesGlobalScope(s.args))
      .filter((s) => !/\brequireAdmin\s*\(/.test(s.fn))
      .map((s) => `${s.file}: ${s.op}(${s.args.replace(/\s+/g, " ").slice(0, 120)})`)
    expect(leaks).toEqual([])
  })

  it("facility actions write CategoryMapping rows with the caller's facility id", () => {
    const bad = [...ops.filter((s) => WRITE_OPS.has(s.op)), ...helpers]
      .filter((s) => /\brequireFacility\s*\(/.test(s.fn))
      .filter((s) => !/facilityId\s*:\s*facility\.id\b|\bfacility\.id\b/.test(s.args))
      .map((s) => `${s.file}: ${s.op}(${s.args.replace(/\s+/g, " ").slice(0, 120)})`)
    expect(bad).toEqual([])
  })

  it("facility imports never coin global taxonomy or rewrite the global vendor row", () => {
    const dir = path.join(REPO_ROOT, "lib/actions")
    const files = [
      ...fs.readdirSync(path.join(dir, "imports")).map((f) => path.join(dir, "imports", f)),
      path.join(dir, "cog-import.ts"),
      path.join(dir, "pricing-files.ts"),
    ].filter((f) => f.endsWith(".ts"))
    const offenders = files.filter((f) => {
      const text = fs.readFileSync(f, "utf8")
      return /\bvendor\s*\.\s*(update|updateMany|upsert)\s*\(|productCategory\s*\.\s*(create|createMany|upsert)\s*\(/.test(text)
    })
    expect(offenders.map((f) => path.relative(REPO_ROOT, f))).toEqual([])
  })

  it("facility-gated files never call the admin-only global writers", () => {
    const adminFile = fs.readFileSync(
      path.join(REPO_ROOT, "lib/actions/admin/category-mappings.ts"),
      "utf8",
    )
    const exported = [...adminFile.matchAll(/export async function (\w+)/g)].map((m) => m[1])
    expect(exported.length).toBeGreaterThan(0)
    for (const name of exported) {
      const body = enclosingFunction(adminFile, adminFile.indexOf(`function ${name}`))
      expect(`${name}: ${/\brequireAdmin\s*\(/.test(body)}`).toBe(`${name}: true`)
    }
  })
})
