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
const GATE_INFRASTRUCTURE = [
  "lib/actions/auth.ts",
  "lib/actions/auth-permissions.ts",
  "lib/actions/analytics/_scope.ts",
  "lib/divisions/caller-divisions.ts",
  "lib/auth/",
]
const RAW_TEXT_HELPERS = new Set(["toSafeResult", "humanizeActionError", "clientErrorMessage"])
const SAFE_TEXT_HELPERS = new Set([
  "userFacingMessage",
  "zodIssueMessage",
  "failAction",
  "unstable_rethrow",
  "isAccessDenied",
])
const RESULT_TEXT_FIELDS = new Set(["error", "message", "reason"])
const USER_ERROR_CLASSES = /(^|\.)(UserFacingError|InvoiceActionError)$/

type CallRef = { kind: "id"; name: string } | { kind: "ns"; ns: string; name: string }

interface FnFacts {
  file: string
  name: string
  exported: boolean
  vendorGate: boolean
  rawText: number | null
  calls: CallRef[]
}

interface FileFacts {
  file: string
  useServer: boolean
  fns: Map<string, FnFacts>
  named: Map<string, { file: string; name: string }>
  namespaces: Map<string, string>
}

export interface Violation {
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

function guardedByApiError(node: ts.Node): boolean {
  let cur: ts.Node | undefined = node.parent
  while (cur && !ts.isFunctionLike(cur)) {
    if (ts.isIfStatement(cur) && /instanceof\s+APIError/.test(cur.expression.getText())) return true
    cur = cur.parent
  }
  return false
}

function calleeText(call: ts.CallExpression): string | null {
  const c = call.expression
  if (ts.isIdentifier(c)) return c.text
  if (ts.isPropertyAccessExpression(c)) return c.name.text
  return null
}

function collectCatchVars(body: ts.Node): Set<string> {
  const out = new Set<string>()
  const visit = (n: ts.Node): void => {
    if (ts.isCatchClause(n) && n.variableDeclaration && ts.isIdentifier(n.variableDeclaration.name)) {
      out.add(n.variableDeclaration.name.text)
    }
    ts.forEachChild(n, visit)
  }
  visit(body)
  return out
}

function isErrorLike(n: ts.Expression, catchVars: Set<string>, tainted: Set<string>): boolean {
  let cur: ts.Expression = n
  while (ts.isParenthesizedExpression(cur) || ts.isAsExpression(cur) || ts.isNonNullExpression(cur)) {
    if (ts.isAsExpression(cur) && /Error\b/.test(cur.type.getText())) return true
    cur = cur.expression
  }
  if (ts.isIdentifier(cur)) {
    return catchVars.has(cur.text) || tainted.has(cur.text) || /^(err|error|e|cause|exc)$/i.test(cur.text)
  }
  if (/\bissues\b/.test(cur.getText())) return false
  return ts.isPropertyAccessExpression(cur) && /^(error|cause|err)$/.test(cur.name.text)
}

function isRawExpr(expr: ts.Node, catchVars: Set<string>, tainted: Set<string>): boolean {
  let raw = false
  const isErrRef = (n: ts.Node): boolean =>
    (ts.isIdentifier(n) && (catchVars.has(n.text) || tainted.has(n.text))) ||
    (ts.isPropertyAccessExpression(n) &&
      n.name.text === "message" &&
      isErrorLike(n.expression, catchVars, tainted))
  const visit = (n: ts.Node): void => {
    if (raw) return
    if (n !== expr && ts.isFunctionLike(n)) return
    if (ts.isPropertyAccessExpression(n) && n.name.text === "message") {
      if (isErrorLike(n.expression, catchVars, tainted)) raw = true
      return
    }
    if (ts.isIdentifier(n) && tainted.has(n.text)) {
      raw = true
      return
    }
    if (ts.isCallExpression(n)) {
      const name = calleeText(n)
      if (
        name === "toString" &&
        ts.isPropertyAccessExpression(n.expression) &&
        isErrRef(n.expression.expression)
      ) {
        raw = true
        return
      }
      if (name && RAW_TEXT_HELPERS.has(name)) {
        raw = true
        return
      }
      const isLogging =
        ts.isPropertyAccessExpression(n.expression) &&
        ts.isIdentifier(n.expression.expression) &&
        n.expression.expression.text === "console"
      if (isLogging) return
      if (name && !SAFE_TEXT_HELPERS.has(name) && n.arguments.some((a) => isErrRef(a))) {
        raw = true
        return
      }
    }
    if (ts.isConditionalExpression(n)) {
      visit(n.whenTrue)
      visit(n.whenFalse)
      return
    }
    ts.forEachChild(n, visit)
  }
  visit(expr)
  return raw
}

function factsFor(
  body: ts.Node,
  sf: ts.SourceFile,
  file: string,
  name: string,
  exported: boolean,
): FnFacts {
  const facts: FnFacts = { file, name, exported, vendorGate: false, rawText: null, calls: [] }
  const catchVars = collectCatchVars(body)
  const tainted = new Set<string>()
  const lineOf = (n: ts.Node) => sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1
  const flag = (n: ts.Node) => {
    if (facts.rawText === null && !guardedByApiError(n)) facts.rawText = lineOf(n)
  }
  const visit = (n: ts.Node): void => {
    if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer) {
      if (isRawExpr(n.initializer, catchVars, tainted)) tainted.add(n.name.text)
    }
    if (ts.isCallExpression(n)) {
      const c = n.expression
      if (ts.isIdentifier(c)) {
        facts.calls.push({ kind: "id", name: c.text })
        if (VENDOR_REACHABLE_GATES.has(c.text)) facts.vendorGate = true
        if (RAW_TEXT_HELPERS.has(c.text)) flag(n)
        if (c.text === "actionFail" && n.arguments.some((a) => isRawExpr(a, catchVars, tainted))) flag(n)
      } else if (ts.isPropertyAccessExpression(c) && ts.isIdentifier(c.expression)) {
        facts.calls.push({ kind: "ns", ns: c.expression.text, name: c.name.text })
        if (VENDOR_REACHABLE_GATES.has(c.name.text)) facts.vendorGate = true
        if (RAW_TEXT_HELPERS.has(c.name.text)) flag(n)
        if (c.name.text === "actionFail" && n.arguments.some((a) => isRawExpr(a, catchVars, tainted))) flag(n)
      }
    }
    if (
      ts.isNewExpression(n) &&
      USER_ERROR_CLASSES.test(n.expression.getText()) &&
      (n.arguments ?? []).some((a) => isRawExpr(a, catchVars, tainted))
    ) {
      flag(n)
    }
    if (
      ts.isPropertyAssignment(n) &&
      ts.isIdentifier(n.name) &&
      RESULT_TEXT_FIELDS.has(n.name.text) &&
      isRawExpr(n.initializer, catchVars, tainted)
    ) {
      flag(n)
    }
    if (
      ts.isShorthandPropertyAssignment(n) &&
      RESULT_TEXT_FIELDS.has(n.name.text) &&
      (tainted.has(n.name.text) || catchVars.has(n.name.text))
    ) {
      flag(n)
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

function resolveModule(fromFile: string, spec: string, known: Set<string>): string | null {
  let base: string
  if (spec.startsWith("@/")) base = spec.slice(2)
  else if (spec.startsWith(".")) base = path.posix.join(path.posix.dirname(fromFile), spec)
  else return null
  for (const cand of [`${base}.ts`, `${base}.tsx`, `${base}/index.ts`, base]) {
    if (known.has(cand)) return cand
  }
  return null
}

export function parseFile(file: string, src: string, known: Set<string>): FileFacts {
  const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const out: FileFacts = {
    file,
    useServer: /^\s*["']use server["']/.test(src),
    fns: new Map(),
    named: new Map(),
    namespaces: new Map(),
  }
  for (const stmt of sf.statements) {
    if (ts.isImportDeclaration(stmt) && ts.isStringLiteral(stmt.moduleSpecifier)) {
      const target = resolveModule(file, stmt.moduleSpecifier.text, known)
      const b = stmt.importClause?.namedBindings
      if (!target || !b) continue
      if (ts.isNamespaceImport(b)) out.namespaces.set(b.name.text, target)
      else for (const el of b.elements) out.named.set(el.name.text, { file: target, name: (el.propertyName ?? el.name).text })
    } else if (ts.isFunctionDeclaration(stmt) && stmt.name && stmt.body) {
      out.fns.set(stmt.name.text, factsFor(stmt.body, sf, file, stmt.name.text, hasExportModifier(stmt)))
    } else if (ts.isVariableStatement(stmt)) {
      for (const d of stmt.declarationList.declarations) {
        if (
          ts.isIdentifier(d.name) &&
          d.initializer &&
          (ts.isArrowFunction(d.initializer) || ts.isFunctionExpression(d.initializer))
        ) {
          out.fns.set(d.name.text, factsFor(d.initializer, sf, file, d.name.text, hasExportModifier(stmt)))
        }
      }
    }
  }
  return out
}

export function vendorErrorTextViolationsIn(files: Map<string, FileFacts>): Violation[] {
  const isInfra = (file: string) => GATE_INFRASTRUCTURE.some((p) => file === p || file.startsWith(p))
  const resolve = (from: FileFacts, ref: CallRef): FnFacts | null => {
    if (ref.kind === "ns") {
      const target = from.namespaces.get(ref.ns)
      return target ? files.get(target)?.fns.get(ref.name) ?? null : null
    }
    const local = from.fns.get(ref.name)
    if (local) return local
    const imp = from.named.get(ref.name)
    return imp ? files.get(imp.file)?.fns.get(imp.name) ?? null : null
  }
  const key = (f: FnFacts) => `${f.file}#${f.name}`
  const reachMemo = new Map<string, boolean>()
  const reachable = (f: FnFacts, seen: Set<string>): boolean => {
    const k = key(f)
    const memo = reachMemo.get(k)
    if (memo !== undefined) return memo
    if (seen.has(k)) return false
    seen.add(k)
    let r = f.vendorGate
    if (!r) {
      const from = files.get(f.file)!
      for (const ref of f.calls) {
        const callee = resolve(from, ref)
        if (callee && !isInfra(callee.file) && reachable(callee, seen)) {
          r = true
          break
        }
      }
    }
    reachMemo.set(k, r)
    return r
  }
  const leakLine = (f: FnFacts, seen: Set<string>): number | null => {
    const k = key(f)
    if (seen.has(k)) return null
    seen.add(k)
    if (f.rawText !== null) return f.rawText
    const from = files.get(f.file)!
    for (const ref of f.calls) {
      const callee = resolve(from, ref)
      if (!callee || isInfra(callee.file)) continue
      const l = leakLine(callee, seen)
      if (l !== null) return l
    }
    return null
  }
  const out: Violation[] = []
  for (const ff of files.values()) {
    if (!ff.useServer) continue
    for (const f of ff.fns.values()) {
      if (!f.exported || !reachable(f, new Set())) continue
      const line = leakLine(f, new Set())
      if (line !== null) out.push({ file: f.file, fn: f.name, line })
    }
  }
  return out
}

function scan(sources: Record<string, string>): string[] {
  const known = new Set(Object.keys(sources))
  const files = new Map<string, FileFacts>()
  for (const [file, src] of Object.entries(sources)) files.set(file, parseFile(file, src, known))
  return vendorErrorTextViolationsIn(files).map((v) => v.fn).sort()
}

const one = (src: string) => scan({ "lib/actions/x.ts": `"use server"\n${src}` })

describe("vendor-reachable server actions never return raw error text", () => {
  it("self-test: toSafeResult, humanizeActionError and err.message behind a vendor gate", () => {
    expect(
      one(`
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
}`),
    ).toEqual(["a", "b", "c", "d"])
  })

  it("self-test: a message saved in a variable and returned later, including the shorthand", () => {
    expect(
      one(`
export async function a() {
  try { await requireVendor() } catch (err) {
    const message = err instanceof Error ? err.message : "x"
    return { ok: false, error: message }
  }
}
export async function b() {
  try { await requireVendor() } catch (err) {
    const error = (err as Error).message
    return { ok: false, error }
  }
}
export async function c() {
  try { await requireVendor() } catch (error) { return { ok: false, error } }
}`),
    ).toEqual(["a", "b", "c"])
  })

  it("self-test: error from a helper given the caught error", () => {
    expect(
      one(`
export async function a() {
  try { await requireVendor() } catch (err) { return { ok: false, error: describeFailure(err) } }
}`),
    ).toEqual(["a"])
  })

  it("self-test: actionFail with raw text", () => {
    expect(
      one(`
export async function a() {
  try { await requireVendor() } catch (err) { return actionFail((err as Error).message) }
}`),
    ).toEqual(["a"])
  })

  it("self-test: UserFacingError built from raw text, also inside failAction", () => {
    expect(
      one(`
export async function a() {
  try { await requireVendor() } catch (err) {
    return failAction("[a]", new UserFacingError((err as Error).message), "Could not save.")
  }
}
export async function b() {
  await requireVendor()
  try { await work() } catch (e) { throw new InvoiceActionError(String(e)) }
}`),
    ).toEqual(["a", "b"])
  })

  it("self-test: err.toString()", () => {
    expect(
      one(`
export async function a() {
  try { await requireVendor() } catch (err) { return { ok: false, error: err.toString() } }
}`),
    ).toEqual(["a"])
  })

  it("self-test: raw text in message: and reason: fields", () => {
    expect(
      one(`
export async function a() {
  await requireVendor()
  const failures = []
  try { await work() } catch (err) { failures.push({ step: "x", reason: err instanceof Error ? err.message : "x" }) }
  return { failures }
}
export async function b() {
  try { await requireVendor() } catch (err) { return { ok: false, message: (err as Error).message } }
}`),
    ).toEqual(["a", "b"])
  })

  it("self-test: namespace imports of the raw-text helpers and of the gates", () => {
    expect(
      scan({
        "lib/actions/safe-result.ts": `export async function toSafeResult() {}`,
        "lib/actions/x.ts": `"use server"
import * as safe from "@/lib/actions/safe-result"
import * as gates from "@/lib/actions/auth"
export async function a() {
  return safe.toSafeResult("a", {}, async () => { await gates.requireVendor(); return 1 })
}`,
      }),
    ).toEqual(["a"])
  })

  it("self-test: a raw reason built in an imported helper and returned by a vendor action", () => {
    expect(
      scan({
        "lib/cog/rematch.ts": `export async function rematch() {
  const failures = []
  try { await work() } catch (err) { failures.push({ step: "x", reason: err instanceof Error ? err.message : String(err) }) }
  return failures
}`,
        "lib/actions/x.ts": `"use server"
import { rematch } from "@/lib/cog/rematch"
export async function a() {
  await requireVendor()
  return { recomputeFailures: await rematch() }
}`,
      }),
    ).toEqual(["a"])
  })

  it("self-test: a vendor gate reached through an imported helper", () => {
    expect(
      scan({
        "lib/vendors/scope.ts": `export async function loadVendorScope() { return requireVendorDivisionScope() }`,
        "lib/actions/x.ts": `"use server"
import { loadVendorScope } from "@/lib/vendors/scope"
export async function a() {
  try { await loadVendorScope() } catch (err) { return { ok: false, error: (err as Error).message } }
}`,
      }),
    ).toEqual(["a"])
  })

  it("self-test: a function that calls requireFacility and, on another branch, a same-file vendor helper", () => {
    expect(
      one(`
async function vendorSide() { return requireVendor() }
export async function a(asVendor: boolean) {
  try {
    if (asVendor) await vendorSide()
    else await requireFacility()
  } catch (err) { return { ok: false, error: (err as Error).message } }
}`),
    ).toEqual(["a"])
  })

  it("self-test: allows failAction, facility-only wrappers, zod issues and better-auth API errors", () => {
    expect(
      one(`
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
}
export async function e() {
  try { await requireVendor() } catch (err) {
    return { ok: false, error: userFacingMessage(err, "Could not save.") }
  }
}
export async function g() {
  try { await requireVendor() } catch (err) {
    const fallback = await retry().catch((e: unknown) => {
      console.error("[g] retry failed", e)
      return { ok: false as const, error: "Retry failed." }
    })
    return fallback
  }
}
export async function f() {
  await requireVendor()
  const rows = await load()
  return rows.map((c) => ({ id: c.id, message: c.message }))
}`),
    ).toEqual([])
  })

  it("self-test: ignores files that are not server actions", () => {
    expect(
      scan({
        "lib/x.ts": `export async function a() { await requireVendor(); return toSafeResult("a", {}, async () => 1) }`,
      }),
    ).toEqual([])
  })

  it("finds no vendor-reachable action that returns raw error text", { timeout: 60_000 }, async () => {
    const abs: string[] = []
    for (const root of SCAN_ROOTS) await walk(path.join(REPO_ROOT, root), abs)
    const rel = abs.map((f) => path.relative(REPO_ROOT, f).split(path.sep).join("/"))
    const known = new Set(rel)
    const files = new Map<string, FileFacts>()
    for (let i = 0; i < abs.length; i++) {
      files.set(rel[i]!, parseFile(rel[i]!, await fs.readFile(abs[i]!, "utf8"), known))
    }
    const violations = vendorErrorTextViolationsIn(files)
    expect(
      violations.map((v) => `${v.file}:${v.line} ${v.fn}`),
      "Return failAction(...) or throw UserFacingError with fixed text instead of returning err.message, String(err), a helper's text or toSafeResult / humanizeActionError in an action a vendor can call",
    ).toEqual([])
  })
})
