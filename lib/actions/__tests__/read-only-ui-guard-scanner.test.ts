import { describe, it, expect } from "vitest"
import { promises as fs } from "fs"
import path from "path"
import ts from "@typescript/typescript6"

const REPO_ROOT = path.resolve(__dirname, "../../..")
const SERVER_ROOTS = ["lib/actions", "app"]
const CLIENT_ROOTS = ["app", "components", "hooks"]
const GUARD_NAMES = new Set(["ReadOnlyGuard", "MutateOnly", "useCanMutate"])
const SKIP_MARKER = "read-only-guard-skip:"

interface SourceFile {
  rel: string
  text: string
  sf: ts.SourceFile
}

async function walk(dir: string, out: string[]): Promise<void> {
  let entries: import("fs").Dirent[]
  try {
    entries = await fs.readdir(dir, { withFileTypes: true })
  } catch {
    return
  }
  for (const e of entries) {
    const full = path.join(dir, e.name)
    if (e.isDirectory()) {
      if (e.name === "__tests__" || e.name === "node_modules" || e.name === "generated") continue
      await walk(full, out)
    } else if (e.isFile() && /\.(ts|tsx)$/.test(e.name) && !/\.test\.tsx?$/.test(e.name)) {
      out.push(full)
    }
  }
}

async function load(roots: string[]): Promise<SourceFile[]> {
  const files: string[] = []
  for (const root of roots) await walk(path.join(REPO_ROOT, root), files)
  const unique = [...new Set(files)]
  return Promise.all(
    unique.map(async (abs) => {
      const rel = path.relative(REPO_ROOT, abs)
      const text = await fs.readFile(abs, "utf8")
      return { rel, text, sf: ts.createSourceFile(rel, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX) }
    }),
  )
}

function directive(text: string, name: string): boolean {
  return new RegExp(`^\\s*['"]${name}['"]`).test(text)
}

function isExported(node: ts.Node): boolean {
  return (
    ts.canHaveModifiers(node) &&
    (ts.getModifiers(node) ?? []).some((m) => m.kind === ts.SyntaxKind.ExportKeyword)
  )
}

interface TopFn {
  name: string
  body: ts.Node
  exported: boolean
}

function topLevelFunctions(sf: ts.SourceFile): TopFn[] {
  const out: TopFn[] = []
  for (const stmt of sf.statements) {
    if (ts.isFunctionDeclaration(stmt) && stmt.name && stmt.body) {
      out.push({ name: stmt.name.text, body: stmt.body, exported: isExported(stmt) })
    } else if (ts.isVariableStatement(stmt)) {
      for (const decl of stmt.declarationList.declarations) {
        const init = decl.initializer
        if (init && (ts.isArrowFunction(init) || ts.isFunctionExpression(init)) && ts.isIdentifier(decl.name)) {
          out.push({ name: decl.name.text, body: init.body, exported: isExported(stmt) })
        }
      }
    }
  }
  return out
}

function calledNames(node: ts.Node): Set<string> {
  const out = new Set<string>()
  const visit = (n: ts.Node): void => {
    if (ts.isCallExpression(n) && ts.isIdentifier(n.expression)) out.add(n.expression.text)
    ts.forEachChild(n, visit)
  }
  visit(node)
  return out
}

function referencedNames(node: ts.Node): Set<string> {
  const out = new Set<string>()
  const visit = (n: ts.Node): void => {
    if (ts.isImportDeclaration(n)) return
    if (ts.isIdentifier(n)) out.add(n.text)
    ts.forEachChild(n, visit)
  }
  visit(node)
  return out
}

function importedNames(sf: ts.SourceFile): Set<string> {
  const out = new Set<string>()
  for (const stmt of sf.statements) {
    if (!ts.isImportDeclaration(stmt) || !stmt.importClause) continue
    const bindings = stmt.importClause.namedBindings
    if (bindings && ts.isNamedImports(bindings)) {
      for (const el of bindings.elements) out.add(el.name.text)
    }
  }
  return out
}

function gatedServerActions(files: SourceFile[]): Set<string> {
  const gated = new Set<string>()
  for (const file of files) {
    if (!directive(file.text, "use server")) continue
    const fns = topLevelFunctions(file.sf)
    const calls = new Map(fns.map((f) => [f.name, calledNames(f.body)]))
    const isGated = (name: string, seen: Set<string>): boolean => {
      const c = calls.get(name)
      if (!c || seen.has(name)) return false
      seen.add(name)
      if (c.has("requireCanMutate")) return true
      for (const callee of c) if (isGated(callee, seen)) return true
      return false
    }
    for (const f of fns) if (f.exported && isGated(f.name, new Set())) gated.add(f.name)
  }
  return gated
}

function gatedHooks(files: SourceFile[], actions: Set<string>): Set<string> {
  const hooks = new Set<string>()
  const candidates: { name: string; refs: Set<string> }[] = []
  for (const file of files) {
    const imported = importedNames(file.sf)
    for (const f of topLevelFunctions(file.sf)) {
      if (!f.exported || !/^use[A-Z]/.test(f.name)) continue
      const refs = new Set([...referencedNames(f.body)].filter((n) => imported.has(n)))
      candidates.push({ name: f.name, refs })
    }
  }
  let grew = true
  while (grew) {
    grew = false
    for (const c of candidates) {
      if (hooks.has(c.name)) continue
      if ([...c.refs].some((r) => actions.has(r) || hooks.has(r))) {
        hooks.add(c.name)
        grew = true
      }
    }
  }
  return hooks
}

function exportedHookBodies(sf: ts.SourceFile): ts.Node[] {
  return topLevelFunctions(sf)
    .filter((f) => f.exported && /^use[A-Z]/.test(f.name))
    .map((f) => f.body)
}

function gatedCallsOutsideHooks(file: SourceFile, gated: Set<string>): string[] {
  const imported = importedNames(file.sf)
  const hookBodies = new Set(exportedHookBodies(file.sf))
  const out = new Set<string>()
  const visit = (n: ts.Node): void => {
    if (ts.isImportDeclaration(n) || ts.isTypeQueryNode(n) || hookBodies.has(n)) return
    if (ts.isIdentifier(n) && imported.has(n.text) && gated.has(n.text)) out.add(n.text)
    ts.forEachChild(n, visit)
  }
  visit(file.sf)
  return [...out].sort()
}

function usesGuard(file: SourceFile): boolean {
  const imported = importedNames(file.sf)
  return [...GUARD_NAMES].some((g) => imported.has(g))
}

function skipReason(file: SourceFile): string | null {
  const ranges: string[] = []
  const scan = ts.createScanner(ts.ScriptTarget.Latest, false, ts.LanguageVariant.JSX, file.text)
  for (let kind = scan.scan(); kind !== ts.SyntaxKind.EndOfFileToken; kind = scan.scan()) {
    if (kind === ts.SyntaxKind.SingleLineCommentTrivia || kind === ts.SyntaxKind.MultiLineCommentTrivia) {
      ranges.push(scan.getTokenText())
    }
  }
  const leading = ts.getLeadingCommentRanges(file.text, 0) ?? []
  for (const r of leading) ranges.push(file.text.slice(r.pos, r.end))
  for (const c of ranges) {
    const idx = c.indexOf(SKIP_MARKER)
    if (idx >= 0) return c.slice(idx + SKIP_MARKER.length).replace(/\*\/$/, "").trim()
  }
  return null
}

interface Finding {
  file: string
  calls: string[]
}

interface Analysis {
  unguarded: Finding[]
  stale: string[]
  noReason: string[]
}

async function analyse(): Promise<Analysis> {
  return analyseFiles(await load(SERVER_ROOTS), await load(CLIENT_ROOTS))
}

function source(rel: string, text: string): SourceFile {
  return { rel, text, sf: ts.createSourceFile(rel, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX) }
}

function analyseFiles(server: SourceFile[], client: SourceFile[]): Analysis {
  const actions = gatedServerActions(server)
  const hooks = gatedHooks(client, actions)
  const gated = new Set([...actions, ...hooks])
  const unguarded: Finding[] = []
  const stale: string[] = []
  const noReason: string[] = []
  for (const file of client) {
    if (!directive(file.text, "use client")) continue
    const calls = gatedCallsOutsideHooks(file, gated)
    const reason = skipReason(file)
    if (reason !== null && reason === "") noReason.push(file.rel)
    if (calls.length === 0) {
      if (reason !== null) stale.push(file.rel)
      continue
    }
    if (usesGuard(file) || reason) continue
    unguarded.push({ file: file.rel, calls })
  }
  return { unguarded, stale, noReason }
}

describe("read-only UI guard scanner", () => {
  it("every client file that calls a requireCanMutate action renders a read-only guard", async () => {
    const { unguarded } = await analyse()
    if (unguarded.length > 0) {
      const detail = unguarded.map((u) => `  ${u.file}  →  ${u.calls.join(", ")}`).join("\n")
      throw new Error(`These client files call a server action gated by requireCanMutate() (directly or
through a hook) but never use ReadOnlyGuard, MutateOnly or useCanMutate, so the read-only tier
sees an enabled control that ends in a refusal. Wrap the control, or, when the file is only
reachable by writers, add a single-line comment with the reason:

    // read-only-guard-skip: <why read-only users never reach this>

${detail}`)
    }
    expect(unguarded).toEqual([])
  })

  it("every skip marker gives a reason", async () => {
    const { noReason } = await analyse()
    expect(noReason).toEqual([])
  })

  it("no skip marker is stale", async () => {
    const { stale } = await analyse()
    expect(stale).toEqual([])
  })

  const action = source(
    "lib/actions/x.ts",
    `"use server"
export async function saveThing() { await requireCanMutate() }
export async function readThing() { return 1 }`,
  )
  const hook = source(
    "hooks/use-thing.ts",
    `"use client"
import { saveThing } from "@/lib/actions/x"
export function useSaveThing() { return useMutation({ mutationFn: saveThing }) }`,
  )

  it("flags a client file that calls a gated hook without a guard", () => {
    const page = source("components/a.tsx", `"use client"
import { useSaveThing } from "@/hooks/use-thing"
export function A() { const m = useSaveThing(); return <button onClick={() => m.mutate()}>Save</button> }`)
    expect(analyseFiles([action], [hook, page]).unguarded.map((u) => u.file)).toEqual(["components/a.tsx"])
  })

  it("accepts a client file that uses ReadOnlyGuard", () => {
    const page = source("components/a.tsx", `"use client"
import { ReadOnlyGuard } from "@/components/shared/auth/can"
import { saveThing } from "@/lib/actions/x"
export function A() { return <ReadOnlyGuard><button onClick={() => saveThing()}>Save</button></ReadOnlyGuard> }`)
    expect(analyseFiles([action], [hook, page]).unguarded).toEqual([])
  })

  it("ignores ungated actions", () => {
    const page = source("components/a.tsx", `"use client"
import { readThing } from "@/lib/actions/x"
export function A() { return <button onClick={() => readThing()}>Read</button> }`)
    expect(analyseFiles([action], [hook, page]).unguarded).toEqual([])
  })

  it("accepts a skip marker with a reason", () => {
    const page = source("components/a.tsx", `"use client"
// read-only-guard-skip: page redirects read-only users
import { saveThing } from "@/lib/actions/x"
export function A() { return <button onClick={() => saveThing()}>Save</button> }`)
    const result = analyseFiles([action], [hook, page])
    expect(result.unguarded).toEqual([])
    expect(result.noReason).toEqual([])
  })

  it("rejects a skip marker without a reason", () => {
    const page = source("components/a.tsx", `"use client"
// read-only-guard-skip:
import { saveThing } from "@/lib/actions/x"
export function A() { return <button onClick={() => saveThing()}>Save</button> }`)
    const result = analyseFiles([action], [hook, page])
    expect(result.noReason).toEqual(["components/a.tsx"])
    expect(result.unguarded.map((u) => u.file)).toEqual(["components/a.tsx"])
  })

  it("reports a stale skip marker on a file with no gated call", () => {
    const page = source("components/a.tsx", `"use client"
// read-only-guard-skip: page redirects read-only users
import { readThing } from "@/lib/actions/x"
export function A() { return <button onClick={() => readThing()}>Read</button> }`)
    expect(analyseFiles([action], [hook, page]).stale).toEqual(["components/a.tsx"])
  })

  it("does not count a type-only reference", () => {
    const page = source("components/a.tsx", `"use client"
import { saveThing } from "@/lib/actions/x"
type R = Awaited<ReturnType<typeof saveThing>>
export function A(_: { r: R }) { return null }`)
    expect(analyseFiles([action], [hook, page]).unguarded).toEqual([])
  })
})
