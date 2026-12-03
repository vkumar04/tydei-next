import { describe, it, expect } from "vitest"
import { promises as fs } from "fs"
import path from "path"
import ts from "@typescript/typescript6"

const REPO_ROOT = path.resolve(__dirname, "../../..")
const SCAN_ROOTS = ["lib", "app"]

const VENDOR_REACHABLE_GATES = new Set([
  "requireVendor",
  "requireVendorDivisionScope",
  "requireAuth",
  "requireContractScope",
  "resolveCallerTenant",
])
const NON_VENDOR_GATES = new Set(["requireFacility", "requireAdmin"])
const RAW_TEXT_HELPERS = new Set(["toSafeResult", "humanizeActionError"])

interface FnFacts {
  exported: boolean
  vendorGate: boolean
  nonVendorGate: boolean
  rawText: number | null
  calls: Set<string>
}

interface Violation {
  file: string
  fn: string
  line: number
}

async function walk(dir: string, out: string[]): Promise<void> {
  let entries
  try {
    entries = await fs.readdir(dir, { withFileTypes: true })
  } catch {
    return
  }
  for (const e of entries) {
    const full = path.join(dir, e.name)
    if (e.isDirectory()) {
      if (e.name === "__tests__" || e.name === "generated" || e.name === "node_modules") continue
      await walk(full, out)
    } else if (e.isFile() && /\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name)) {
      out.push(full)
    }
  }
}

function calleeName(call: ts.CallExpression): string | null {
  const callee = call.expression
  if (ts.isIdentifier(callee)) return callee.text
  return null
}

function guardedByApiError(node: ts.Node): boolean {
  let cur: ts.Node | undefined = node.parent
  while (cur && !ts.isFunctionLike(cur)) {
    if (ts.isIfStatement(cur) && /instanceof\s+APIError/.test(cur.expression.getText())) return true
    cur = cur.parent
  }
  return false
}

function isRawMessageError(prop: ts.PropertyAssignment): boolean {
  if (!ts.isIdentifier(prop.name) || prop.name.text !== "error") return false
  let raw = false
  const visit = (n: ts.Node): void => {
    if (ts.isPropertyAccessExpression(n) && n.name.text === "message") {
      if (!/\bissues\b/.test(n.expression.getText())) raw = true
    }
    if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === "String") {
      raw = true
    }
    ts.forEachChild(n, visit)
  }
  visit(prop.initializer)
  return raw && !guardedByApiError(prop)
}

function factsFor(body: ts.Node, sf: ts.SourceFile, exported: boolean): FnFacts {
  const facts: FnFacts = {
    exported,
    vendorGate: false,
    nonVendorGate: false,
    rawText: null,
    calls: new Set(),
  }
  const visit = (n: ts.Node): void => {
    if (ts.isCallExpression(n)) {
      const name = calleeName(n)
      if (name) {
        facts.calls.add(name)
        if (VENDOR_REACHABLE_GATES.has(name)) facts.vendorGate = true
        if (NON_VENDOR_GATES.has(name)) facts.nonVendorGate = true
        if (RAW_TEXT_HELPERS.has(name) && facts.rawText === null) {
          facts.rawText = sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1
        }
      }
    }
    if (ts.isPropertyAssignment(n) && isRawMessageError(n) && facts.rawText === null) {
      facts.rawText = sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1
    }
    ts.forEachChild(n, visit)
  }
  visit(body)
  return facts
}

function hasExportModifier(node: ts.Node): boolean {
  return (
    ts.canHaveModifiers(node) &&
    (ts.getModifiers(node) ?? []).some((m) => m.kind === ts.SyntaxKind.ExportKeyword)
  )
}

export function vendorErrorTextViolations(file: string, src: string): Violation[] {
  if (!/^\s*["']use server["']/.test(src)) return []
  const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
  const fns = new Map<string, FnFacts>()
  for (const stmt of sf.statements) {
    if (ts.isFunctionDeclaration(stmt) && stmt.name && stmt.body) {
      fns.set(stmt.name.text, factsFor(stmt.body, sf, hasExportModifier(stmt)))
    } else if (ts.isVariableStatement(stmt)) {
      for (const d of stmt.declarationList.declarations) {
        if (
          ts.isIdentifier(d.name) &&
          d.initializer &&
          (ts.isArrowFunction(d.initializer) || ts.isFunctionExpression(d.initializer))
        ) {
          fns.set(d.name.text, factsFor(d.initializer, sf, hasExportModifier(stmt)))
        }
      }
    }
  }

  const reachMemo = new Map<string, boolean>()
  const reachable = (name: string, seen: Set<string>): boolean => {
    const memo = reachMemo.get(name)
    if (memo !== undefined) return memo
    const f = fns.get(name)
    if (!f || seen.has(name)) return false
    seen.add(name)
    let r = f.vendorGate
    if (!r && !f.nonVendorGate) {
      for (const c of f.calls) if (fns.has(c) && reachable(c, seen)) r = true
    }
    reachMemo.set(name, r)
    return r
  }
  const leakLine = (name: string, seen: Set<string>): number | null => {
    const f = fns.get(name)
    if (!f || seen.has(name)) return null
    seen.add(name)
    if (f.rawText !== null) return f.rawText
    for (const c of f.calls) {
      const l = fns.has(c) ? leakLine(c, seen) : null
      if (l !== null) return l
    }
    return null
  }

  const out: Violation[] = []
  for (const [name, f] of fns) {
    if (!f.exported) continue
    if (!reachable(name, new Set())) continue
    const line = leakLine(name, new Set())
    if (line !== null) out.push({ file, fn: name, line })
  }
  return out
}

describe("vendor-reachable server actions never return raw error text", () => {
  it("self-test: flags toSafeResult and raw err.message behind a vendor gate", () => {
    const src = `"use server"
export async function a() {
  return toSafeResult("a", {}, async () => { await requireVendor(); return 1 })
}
export async function b() {
  try { await requireVendorDivisionScope() } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "x" }
  }
}
async function inner(key: string) { await requireAuth(); return key }
export async function c(key: string) {
  try { return { ok: true, data: await inner(key) } } catch (err) {
    return { ok: false, error: humanizeActionError(err) }
  }
}
export async function d() {
  try { await requireVendor() } catch (err) { return { ok: false, error: String(err) } }
}`
    expect(vendorErrorTextViolations("x.ts", src).map((v) => v.fn).sort()).toEqual([
      "a",
      "b",
      "c",
      "d",
    ])
  })

  it("self-test: allows failAction, facility-only wrappers, zod issues and better-auth API errors", () => {
    const src = `"use server"
export async function a() {
  try { await requireVendor() } catch (err) { return failAction("[a]", err, "Could not save.") }
}
async function facilityOnly() { await requireFacility(); return 1 }
export async function b() { return toSafeResult("b", {}, () => facilityOnly()) }
export async function c(input: unknown) {
  await requireVendor()
  const parsed = schema.safeParse(input)
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid" }
}
export async function d() {
  try { await requireAuth() } catch (err) {
    if (err instanceof APIError && err.message) return { ok: false, error: err.message }
    throw err
  }
}`
    expect(vendorErrorTextViolations("x.ts", src)).toEqual([])
  })

  it("self-test: ignores files that are not server actions", () => {
    const src = `export async function a() { await requireVendor(); return toSafeResult("a", {}, async () => 1) }`
    expect(vendorErrorTextViolations("x.ts", src)).toEqual([])
  })

  it("finds no vendor-reachable action that returns raw error text", async () => {
    const files: string[] = []
    for (const root of SCAN_ROOTS) await walk(path.join(REPO_ROOT, root), files)
    const violations: Violation[] = []
    for (const file of files) {
      const src = await fs.readFile(file, "utf8")
      for (const v of vendorErrorTextViolations(path.relative(REPO_ROOT, file), src)) {
        violations.push(v)
      }
    }
    expect(
      violations.map((v) => `${v.file}:${v.line} ${v.fn}`),
      "Return failAction(...) or throw UserFacingError instead of toSafeResult / humanizeActionError / err.message in an action a vendor can call",
    ).toEqual([])
  })
})
