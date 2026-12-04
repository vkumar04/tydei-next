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
const PERMISSION_GATES = new Set(["requireCan", "requireCanMutate"])
const NON_VENDOR_GATES = new Set(["requireFacility", "requireAdmin"])
const RAW_TEXT_HELPERS = new Set(["toSafeResult", "humanizeActionError", "clientErrorMessage"])
const SAFE_TEXT_HELPERS = new Set([
  "userFacingMessage",
  "zodIssueMessage",
  "failAction",
  "unstable_rethrow",
  "isAccessDenied",
  "isPrismaClientError",
])
const RESULT_TEXT_FIELDS = new Set([
  "error",
  "errors",
  "errorMessage",
  "errorText",
  "message",
  "messages",
  "reason",
  "reasons",
  "warning",
  "warnings",
  "detail",
  "details",
  "note",
  "notes",
  "failures",
])
const RESULT_TEXT_ARRAYS = new Set(["errors", "messages", "reasons", "warnings", "notes", "failures"])
const ERROR_TEXT_PROPS = new Set(["message", "stack"])
const SAFE_CATCH_PROPS = new Set(["code", "name", "digest", "status", "issues"])
const FALLBACK_ARG: Record<string, number> = { failAction: 2, userFacingMessage: 1 }
const SETTLED_ERROR_PROPS = new Set(["reason", "error", "message", "stack"])
const USER_ERROR_CLASSES = /(^|\.)(UserFacingError|InvoiceActionError)$/

type CallRef = { kind: "id"; name: string } | { kind: "ns"; ns: string; name: string }

interface FnFacts {
  file: string
  name: string
  exported: boolean
  vendorGate: boolean
  permissionGate: boolean
  nonVendorGate: boolean
  rawText: number | null
  returnRaw: number | null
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

function unwrap(n: ts.Expression): ts.Expression {
  let cur = n
  while (ts.isParenthesizedExpression(cur) || ts.isAsExpression(cur) || ts.isNonNullExpression(cur)) {
    cur = cur.expression
  }
  return cur
}

function bindingNames(name: ts.BindingName, out: string[]): string[] {
  if (ts.isIdentifier(name)) out.push(name.text)
  else for (const el of name.elements) if (!ts.isOmittedExpression(el)) bindingNames(el.name, out)
  return out
}

interface TaintState {
  catchVars: Set<string>
  tainted: Set<string>
}

function collectCatchVars(body: ts.Node, state: TaintState): void {
  const visit = (n: ts.Node): void => {
    if (ts.isCatchClause(n) && n.variableDeclaration) {
      const decl = n.variableDeclaration.name
      if (ts.isIdentifier(decl)) state.catchVars.add(decl.text)
      else for (const name of bindingNames(decl, [])) state.tainted.add(name)
    }
    if (
      ts.isCallExpression(n) &&
      ts.isPropertyAccessExpression(n.expression) &&
      (n.expression.name.text === "catch" || n.expression.name.text === "then")
    ) {
      const handler = n.expression.name.text === "catch" ? n.arguments[0] : n.arguments[1]
      if (handler && (ts.isArrowFunction(handler) || ts.isFunctionExpression(handler))) {
        const param = handler.parameters[0]
        if (param) {
          if (ts.isIdentifier(param.name)) state.catchVars.add(param.name.text)
          else for (const name of bindingNames(param.name, [])) state.tainted.add(name)
        }
      }
    }
    ts.forEachChild(n, visit)
  }
  visit(body)
}

function isErrorLike(n: ts.Expression, state: TaintState): boolean {
  let cur: ts.Expression = n
  while (ts.isParenthesizedExpression(cur) || ts.isAsExpression(cur) || ts.isNonNullExpression(cur)) {
    if (ts.isAsExpression(cur) && /Error\b/.test(cur.type.getText())) return true
    cur = cur.expression
  }
  if (ts.isIdentifier(cur)) {
    return (
      state.catchVars.has(cur.text) ||
      state.tainted.has(cur.text) ||
      /^(err|error|e|cause|exc)$/i.test(cur.text)
    )
  }
  if (/\bissues\b/.test(cur.getText())) return false
  return ts.isPropertyAccessExpression(cur) && /^(error|cause|err|reason)$/.test(cur.name.text)
}

function isErrRef(n: ts.Expression, state: TaintState, settled: boolean): boolean {
  const cur = unwrap(n)
  if (ts.isIdentifier(cur)) return state.catchVars.has(cur.text) || state.tainted.has(cur.text)
  if (ts.isPropertyAccessExpression(cur)) {
    if (ERROR_TEXT_PROPS.has(cur.name.text) && isErrorLike(cur.expression, state)) return true
    if (settled && SETTLED_ERROR_PROPS.has(cur.name.text)) return true
  }
  return false
}

function handlerReturnsRaw(
  fn: ts.ArrowFunction | ts.FunctionExpression,
  state: TaintState,
): boolean {
  if (!ts.isBlock(fn.body)) return isRawExpr(fn.body, state)
  let raw = false
  const visit = (n: ts.Node): void => {
    if (raw) return
    if (ts.isFunctionLike(n)) return
    if (ts.isReturnStatement(n) && n.expression && isRawExpr(n.expression, state)) raw = true
    ts.forEachChild(n, visit)
  }
  ts.forEachChild(fn.body, visit)
  return raw
}

function isRawExpr(expr: ts.Node, state: TaintState): boolean {
  let raw = false
  const visit = (n: ts.Node): void => {
    if (raw) return
    if (n !== expr && ts.isFunctionLike(n)) return
    if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.InstanceOfKeyword) return
    if (ts.isPropertyAccessExpression(n)) {
      if (ERROR_TEXT_PROPS.has(n.name.text) && isErrorLike(n.expression, state)) {
        raw = true
        return
      }
      const recv = unwrap(n.expression)
      if (ts.isIdentifier(recv) && state.catchVars.has(recv.text)) {
        if (!SAFE_CATCH_PROPS.has(n.name.text)) raw = true
        return
      }
      ts.forEachChild(n, visit)
      return
    }
    if (
      ts.isIdentifier(n) &&
      !(ts.isPropertyAssignment(n.parent) && n.parent.name === n) &&
      (state.tainted.has(n.text) || state.catchVars.has(n.text))
    ) {
      raw = true
      return
    }
    if (ts.isTemplateExpression(n)) {
      if (n.templateSpans.some((sp) => isErrRef(sp.expression, state, true))) {
        raw = true
        return
      }
    }
    if (ts.isCallExpression(n)) {
      const name = calleeText(n)
      const isLogging =
        ts.isPropertyAccessExpression(n.expression) &&
        ts.isIdentifier(n.expression.expression) &&
        n.expression.expression.text === "console"
      if (isLogging) return
      if (name && Object.hasOwn(FALLBACK_ARG, name)) {
        const fallback = n.arguments[FALLBACK_ARG[name]!]
        if (fallback && isRawExpr(fallback, state)) raw = true
        return
      }
      if (name && SAFE_TEXT_HELPERS.has(name)) return
      if (name === "catch" || name === "then") {
        const handler = name === "catch" ? n.arguments[0] : n.arguments[1]
        if (handler && (ts.isArrowFunction(handler) || ts.isFunctionExpression(handler))) {
          if (handlerReturnsRaw(handler, state)) {
            raw = true
            return
          }
        }
      }
      if (
        name === "toString" &&
        ts.isPropertyAccessExpression(n.expression) &&
        (isErrRef(n.expression.expression, state, true) || isErrorLike(n.expression.expression, state))
      ) {
        raw = true
        return
      }
      if (name && RAW_TEXT_HELPERS.has(name)) {
        raw = true
        return
      }
      if (name === "String" && n.arguments.some((a) => isErrRef(a, state, true))) {
        raw = true
        return
      }
      if (name && n.arguments.some((a) => isErrRef(a, state, false))) {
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

function enclosingFunction(n: ts.Node): ts.Node | null {
  let cur: ts.Node | undefined = n.parent
  while (cur && !ts.isFunctionLike(cur)) cur = cur.parent
  return cur ?? null
}

function wrappedFunctions(init: ts.Expression, out: ts.Node[]): ts.Node[] {
  const e = unwrap(init)
  if (ts.isArrowFunction(e) || ts.isFunctionExpression(e)) out.push(e)
  else if (ts.isCallExpression(e)) for (const a of e.arguments) wrappedFunctions(a, out)
  return out
}

function factsFor(
  body: ts.Node,
  sf: ts.SourceFile,
  file: string,
  name: string,
  exported: boolean,
  ownFns: readonly ts.Node[],
): FnFacts {
  const facts: FnFacts = {
    file,
    name,
    exported,
    vendorGate: false,
    permissionGate: false,
    nonVendorGate: false,
    rawText: null,
    returnRaw: null,
    calls: [],
  }
  const state: TaintState = { catchVars: new Set(), tainted: new Set() }
  collectCatchVars(body, state)
  const lineOf = (n: ts.Node) => sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1
  const flag = (n: ts.Node) => {
    if (facts.rawText === null && !guardedByApiError(n)) facts.rawText = lineOf(n)
  }
  const isSinkTarget = (target: ts.Expression): boolean => {
    const t = unwrap(target)
    if (ts.isPropertyAccessExpression(t)) return RESULT_TEXT_FIELDS.has(t.name.text)
    if (ts.isElementAccessExpression(t) && ts.isStringLiteral(t.argumentExpression)) {
      return RESULT_TEXT_FIELDS.has(t.argumentExpression.text)
    }
    return false
  }
  const noteGate = (callee: string) => {
    if (VENDOR_REACHABLE_GATES.has(callee)) facts.vendorGate = true
    if (PERMISSION_GATES.has(callee)) facts.permissionGate = true
    if (NON_VENDOR_GATES.has(callee)) facts.nonVendorGate = true
  }
  const checkSpecialCall = (callee: string, n: ts.CallExpression) => {
    if (RAW_TEXT_HELPERS.has(callee)) flag(n)
    if (callee === "actionFail" && n.arguments.some((a) => isRawExpr(a, state))) flag(n)
    if (Object.hasOwn(FALLBACK_ARG, callee)) {
      const fallback = n.arguments[FALLBACK_ARG[callee]!]
      if (fallback && isRawExpr(fallback, state)) flag(n)
    }
    if (
      (callee === "push" || callee === "unshift") &&
      ts.isPropertyAccessExpression(n.expression) &&
      ts.isIdentifier(n.expression.expression) &&
      RESULT_TEXT_ARRAYS.has(n.expression.expression.text) &&
      n.arguments.some((a) => isRawExpr(a, state))
    ) {
      flag(n)
    }
  }
  const visit = (n: ts.Node): void => {
    if (ts.isVariableDeclaration(n) && n.initializer) {
      const init = n.initializer
      if (ts.isIdentifier(n.name)) {
        if (isRawExpr(init, state)) state.tainted.add(n.name.text)
      } else {
        const fromError =
          isErrRef(init, state, true) || isErrorLike(init, state) || isRawExpr(init, state)
        if (fromError) for (const nm of bindingNames(n.name, [])) state.tainted.add(nm)
      }
    }
    if (
      ts.isBinaryExpression(n) &&
      (n.operatorToken.kind === ts.SyntaxKind.EqualsToken ||
        n.operatorToken.kind === ts.SyntaxKind.PlusEqualsToken) &&
      isRawExpr(n.right, state)
    ) {
      const left = unwrap(n.left)
      if (ts.isIdentifier(left)) state.tainted.add(left.text)
      else if (isSinkTarget(left)) flag(n)
    }
    if (ts.isCallExpression(n)) {
      const c = n.expression
      if (ts.isIdentifier(c)) {
        facts.calls.push({ kind: "id", name: c.text })
        noteGate(c.text)
        checkSpecialCall(c.text, n)
      } else if (ts.isPropertyAccessExpression(c) && ts.isIdentifier(c.expression)) {
        facts.calls.push({ kind: "ns", ns: c.expression.text, name: c.name.text })
        noteGate(c.name.text)
        checkSpecialCall(c.name.text, n)
      }
    }
    if (
      ts.isNewExpression(n) &&
      USER_ERROR_CLASSES.test(n.expression.getText()) &&
      (n.arguments ?? []).some((a) => isRawExpr(a, state))
    ) {
      flag(n)
    }
    if (
      ts.isPropertyAssignment(n) &&
      (ts.isIdentifier(n.name) || ts.isStringLiteral(n.name)) &&
      RESULT_TEXT_FIELDS.has(n.name.text) &&
      isRawExpr(n.initializer, state)
    ) {
      flag(n)
    }
    if (
      ts.isReturnStatement(n) &&
      n.expression &&
      facts.returnRaw === null &&
      ownFns.includes(enclosingFunction(n) ?? n) &&
      !guardedByApiError(n) &&
      isRawExpr(n.expression, state)
    ) {
      facts.returnRaw = lineOf(n)
    }
    if (
      ts.isShorthandPropertyAssignment(n) &&
      RESULT_TEXT_FIELDS.has(n.name.text) &&
      (state.tainted.has(n.name.text) || state.catchVars.has(n.name.text))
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
  const localExports = new Set<string>()
  for (const stmt of sf.statements) {
    if (
      ts.isExportDeclaration(stmt) &&
      !stmt.moduleSpecifier &&
      !stmt.isTypeOnly &&
      stmt.exportClause &&
      ts.isNamedExports(stmt.exportClause)
    ) {
      for (const el of stmt.exportClause.elements) {
        if (!el.isTypeOnly) localExports.add((el.propertyName ?? el.name).text)
      }
    }
  }
  for (const stmt of sf.statements) {
    if (ts.isImportDeclaration(stmt) && ts.isStringLiteral(stmt.moduleSpecifier)) {
      const target = resolveModule(file, stmt.moduleSpecifier.text, known)
      const b = stmt.importClause?.namedBindings
      if (!target || !b) continue
      if (ts.isNamespaceImport(b)) out.namespaces.set(b.name.text, target)
      else for (const el of b.elements) out.named.set(el.name.text, { file: target, name: (el.propertyName ?? el.name).text })
    } else if (ts.isFunctionDeclaration(stmt) && stmt.name && stmt.body) {
      out.fns.set(
        stmt.name.text,
        factsFor(stmt.body, sf, file, stmt.name.text, hasExportModifier(stmt), [stmt]),
      )
    } else if (ts.isVariableStatement(stmt)) {
      for (const d of stmt.declarationList.declarations) {
        if (!ts.isIdentifier(d.name) || !d.initializer) continue
        const own = wrappedFunctions(d.initializer, [])
        if (own.length === 0) continue
        out.fns.set(
          d.name.text,
          factsFor(d.initializer, sf, file, d.name.text, hasExportModifier(stmt), own),
        )
      }
    }
  }
  for (const name of localExports) {
    const f = out.fns.get(name)
    if (f) f.exported = true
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
      const permissionOnly = f.permissionGate && !f.nonVendorGate
      if (!f.exported || !(permissionOnly || reachable(f, new Set()))) continue
      const line = f.returnRaw ?? leakLine(f, new Set())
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

  it("self-test: taint on assignment, to a variable and to a result field", () => {
    expect(
      one(`
export async function a() {
  let msg = "Could not save."
  try { await requireVendor() } catch (err) { msg = (err as Error).message }
  return { ok: false, error: msg }
}
export async function b() {
  const out: { ok: boolean; error?: string } = { ok: true }
  try { await requireVendor() } catch (err) { out.error = (err as Error).message }
  return out
}`),
    ).toEqual(["a", "b"])
  })

  it("self-test: the caught error used directly in a template, a concatenation or a field", () => {
    expect(
      one(`
export async function a() {
  try { await requireVendor() } catch (err) { return { ok: false, error: \`failed: \${err}\` } }
}
export async function b() {
  try { await requireVendor() } catch (err) { return { ok: false, error: "failed: " + err } }
}
export async function c() {
  try { await requireVendor() } catch (err) { return { ok: false, error: err } }
}`),
    ).toEqual(["a", "b", "c"])
  })

  it("self-test: instanceof checks, safe helpers and console arguments do not count as using the error", () => {
    expect(
      one(`
export async function a() {
  try { await requireVendor() } catch (err) {
    console.error("[a]", err)
    return { ok: false, error: err instanceof UserFacingError ? userFacingMessage(err, "x") : "Could not save." }
  }
}`),
    ).toEqual([])
  })

  it("self-test: (err as Error).toString() and .stack", () => {
    expect(
      one(`
export async function a() {
  try { await requireVendor() } catch (err) { return { ok: false, error: (err as Error).toString() } }
}
export async function b() {
  try { await requireVendor() } catch (err) { return { ok: false, error: (err as Error).stack } }
}`),
    ).toEqual(["a", "b"])
  })

  it("self-test: a .catch callback's parameter, inlined or assigned", () => {
    expect(
      one(`
export async function a() {
  await requireVendor()
  const text = await work().then(() => "").catch((e) => String(e))
  return { ok: false, error: text }
}
export async function b() {
  await requireVendor()
  return { ok: false, error: await work().catch((e: unknown) => \`\${e}\`) }
}`),
    ).toEqual(["a", "b"])
  })

  it("self-test: aliases and destructures of the caught error", () => {
    expect(
      one(`
export async function a() {
  try { await requireVendor() } catch (err) {
    const f = err as Error
    return { ok: false, error: f.message }
  }
}
export async function b() {
  try { await requireVendor() } catch (err) {
    const { message } = err as Error
    return { ok: false, error: message }
  }
}
export async function c() {
  try { await requireVendor() } catch ({ message }) { return { ok: false, error: message } }
}`),
    ).toEqual(["a", "b", "c"])
  })

  it("self-test: settled results stringified from allSettled and mapInBatchesSettled", () => {
    expect(
      one(`
export async function a() {
  await requireVendor()
  const results = await Promise.allSettled(jobs())
  return results.map((r) => (r.status === "rejected" ? { reason: String(r.reason) } : { reason: null }))
}
export async function b() {
  await requireVendor()
  const results = await mapInBatchesSettled(items(), 4, run)
  return results.map((r) => (r.ok ? { error: null } : { error: String(r.error) }))
}`),
    ).toEqual(["a", "b"])
  })

  it("self-test: warning and detail fields", () => {
    expect(
      one(`
export async function a() {
  try { await requireVendor() } catch (err) { return { ok: true, warning: (err as Error).message } }
}
export async function b() {
  try { await requireVendor() } catch (err) { return { ok: false, error: "x", detail: String(err) } }
}`),
    ).toEqual(["a", "b"])
  })

  it("self-test: failAction's fallback built from raw text", () => {
    expect(
      one(`
export async function a() {
  try { await requireVendor() } catch (err) { return failAction("[a]", err, (err as Error).message) }
}`),
    ).toEqual(["a"])
  })

  it("self-test: userFacingMessage's fallback built from raw text", () => {
    expect(
      one(`
export async function a() {
  try { await requireVendor() } catch (err) { return { ok: false, error: userFacingMessage(err, (err as Error).message) } }
}
export async function b() {
  try { await requireVendor() } catch (err) { throw new UserFacingError(userFacingMessage(err, String(err))) }
}
export async function c() {
  try { await requireVendor() } catch (err) { return { ok: false, error: userFacingMessage(err, "Could not save.") } }
}`),
    ).toEqual(["a", "b"])
  })

  it("self-test: properties of the caught error other than code, name, digest and status", () => {
    expect(
      one(`
export async function a() {
  try { await requireVendor() } catch (err) { return { ok: false, error: String(err.cause) } }
}
export async function b() {
  try { await requireVendor() } catch (err) { return { ok: false, error: err.meta?.cause } }
}
export async function c() {
  try { await requireVendor() } catch (err) { return { ok: false, error: err.originalError.message } }
}
export async function d() {
  try { await requireVendor() } catch (err) { return { ok: false, error: err.response.data.error } }
}
export async function e() {
  try { await requireVendor() } catch (err) {
    return { ok: false, error: "Could not save.", code: err.code, kind: err.name, digest: err.digest, status: err.status }
  }
}`),
    ).toEqual(["a", "b", "c", "d"])
  })

  it("self-test: plural and other text fields, and string failure arrays", () => {
    expect(
      one(`
export async function a() {
  try { await requireVendor() } catch (err) { return { ok: false, errors: [(err as Error).message] } }
}
export async function b() {
  try { await requireVendor() } catch (err) { return { ok: false, errorMessage: String(err) } }
}
export async function c() {
  try { await requireVendor() } catch (err) { return { ok: true, note: \`partial: \${err}\` } }
}
export async function d() {
  await requireVendor()
  const failures: string[] = []
  try { await work() } catch (err) { failures.push(String(err)) }
  return { ok: true, failures }
}
export async function e() {
  await requireVendor()
  const failures: string[] = []
  try { await work() } catch (err) { console.error("[e]", err); failures.push("Step failed.") }
  return { ok: true, failures }
}`),
    ).toEqual(["a", "b", "c", "d"])
  })

  it("self-test: a bare return of raw text from the action itself", () => {
    expect(
      one(`
export async function a() {
  try { await requireVendor(); return "" } catch (err) { return String(err) }
}
export async function b() {
  try { await requireVendor(); return "" } catch (err) { return err instanceof Error ? err.message : "x" }
}
export async function c() {
  try { await requireVendor(); return null } catch (err) { console.error("[c]", err); return "Could not load." }
}
export async function d() {
  await requireVendor()
  return work().catch((err) => { console.error("[d]", err); return null })
}`),
    ).toEqual(["a", "b"])
  })

  it("self-test: an action exported as a wrapped arrow function", () => {
    expect(
      one(`
export const a = withAudit(async () => {
  try { await requireVendor() } catch (err) { return { ok: false, error: (err as Error).message } }
})
export const b = toSafeResult.bind(null, "b")
export const c = wrap(async () => {
  await requireVendor()
  try { await work() } catch (err) { return String(err) }
})
export const d = withAudit(async () => {
  try { await requireVendor() } catch (err) { return failAction("[d]", err, "Could not save.") }
})`),
    ).toEqual(["a", "c"])
  })

  it("self-test: a local export clause counts as exported", () => {
    expect(
      one(`
async function a() {
  try { await requireVendor() } catch (err) { return { ok: false, error: (err as Error).message } }
}
export { a }`),
    ).toEqual(["a"])
  })

  it("self-test: an action gated only by requireCan or requireCanMutate is reachable by a vendor", () => {
    expect(
      one(`
export async function a() {
  try { await requireCanMutate() } catch (err) { return { ok: false, error: (err as Error).message } }
}
export async function b() {
  try { await requireCan("members.manage") } catch (err) { return { ok: false, error: String(err) } }
}
export async function c() {
  try { await requireFacility(); await requireCanMutate() } catch (err) { return { ok: false, error: String(err) } }
}`),
    ).toEqual(["a", "b"])
  })

  it.each([
    "a function value stored in a variable or object and called through it",
    "an error re-thrown and caught, then returned, in another module",
    "default imports and export-from re-exports",
    "dynamic or computed property names on the result",
    "text built from the error in a helper outside lib/ and app/",
  ])("not statically detectable, needs review: %s", (gap) => {
    expect(gap.length).toBeGreaterThan(0)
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
