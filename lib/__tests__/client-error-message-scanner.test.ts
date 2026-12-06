import { describe, it, expect } from "vitest"
import { promises as fs } from "fs"
import path from "path"
import ts from "@typescript/typescript6"

const REPO_ROOT = path.resolve(__dirname, "../..")
const ROOTS = ["app", "components", "hooks"]

const ALLOWLIST = new Map<string, string>([
  ["components/providers.tsx#isStaleActionError", "matches the stale server-action text; never displayed"],
  ["hooks/use-contracts.ts#humanizeServerActionError", "is itself the digest-aware humanizer"],
  ["hooks/use-account.ts#unwrap", "reads a better-auth client result, never a thrown server-action error"],
])
const USED_ALLOWLIST = new Set<string>()

interface Hit {
  file: string
  line: number
  text: string
}

async function walk(dir: string, out: string[]): Promise<void> {
  const entries = await fs.readdir(dir, { withFileTypes: true })
  for (const e of entries) {
    const full = path.join(dir, e.name)
    if (e.isDirectory()) {
      if (e.name === "__tests__" || e.name === "node_modules") continue
      if (path.relative(REPO_ROOT, full) === path.join("app", "api")) continue
      await walk(full, out)
    } else if (e.isFile() && /\.(ts|tsx)$/.test(e.name) && !/\.test\.tsx?$/.test(e.name)) {
      out.push(full)
    }
  }
}

function isToastError(call: ts.CallExpression): boolean {
  const callee = call.expression
  return (
    ts.isPropertyAccessExpression(callee) &&
    callee.name.text === "error" &&
    ts.isIdentifier(callee.expression) &&
    callee.expression.text === "toast"
  )
}

function isErrorMessageAccess(node: ts.Node): node is ts.PropertyAccessExpression {
  if (!ts.isPropertyAccessExpression(node) || node.name.text !== "message") return false
  const target = node.expression
  if (ts.isIdentifier(target)) return true
  return ts.isPropertyAccessExpression(target) && /error$/i.test(target.name.text)
}

function sameText(a: ts.Node, b: ts.Node, sf: ts.SourceFile): boolean {
  return a.getText(sf) === b.getText(sf)
}

function isInstanceofErrorTernary(node: ts.Node, sf: ts.SourceFile): boolean {
  if (!ts.isConditionalExpression(node)) return false
  let cond: ts.Expression = node.condition
  if (ts.isBinaryExpression(cond) && cond.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) {
    cond = cond.left
  }
  if (!ts.isBinaryExpression(cond) || cond.operatorToken.kind !== ts.SyntaxKind.InstanceOfKeyword) return false
  if (cond.right.getText(sf) !== "Error") return false
  const whenTrue = node.whenTrue
  return (
    ts.isPropertyAccessExpression(whenTrue) &&
    whenTrue.name.text === "message" &&
    sameText(whenTrue.expression, cond.left, sf)
  )
}

function isMessageOrFallback(node: ts.Node): boolean {
  return (
    ts.isBinaryExpression(node) &&
    node.operatorToken.kind === ts.SyntaxKind.BarBarToken &&
    isErrorMessageAccess(node.left)
  )
}

function enclosingFunctionName(node: ts.Node): string | null {
  let cur: ts.Node | undefined = node
  let name: string | null = null
  while (cur) {
    if (ts.isFunctionDeclaration(cur) && cur.name) name = cur.name.text
    else if (ts.isVariableDeclaration(cur) && ts.isIdentifier(cur.name) && cur.initializer && (ts.isArrowFunction(cur.initializer) || ts.isFunctionExpression(cur.initializer))) {
      name = cur.name.text
    }
    cur = cur.parent
  }
  return name
}

function scanSource(rel: string, text: string): Hit[] {
  const sf = ts.createSourceFile(rel, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const hits: Hit[] = []
  const report = (node: ts.Node): void => {
    const key = `${rel}#${enclosingFunctionName(node) ?? ""}`
    if (ALLOWLIST.has(key)) {
      USED_ALLOWLIST.add(key)
      return
    }
    const line = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1
    hits.push({ file: rel, line, text: node.getText(sf).replace(/\s+/g, " ").slice(0, 100) })
  }
  const visit = (node: ts.Node, inToastError: boolean): void => {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "clientErrorMessage") {
      return
    }
    if (isInstanceofErrorTernary(node, sf) || isMessageOrFallback(node)) {
      report(node)
      return
    }
    if (inToastError && isErrorMessageAccess(node)) {
      report(node)
      return
    }
    const nextInToast = inToastError || (ts.isCallExpression(node) && isToastError(node))
    ts.forEachChild(node, (c) => visit(c, nextInToast))
  }
  visit(sf, false)
  return hits
}

async function scanAll(): Promise<Hit[]> {
  const files: string[] = []
  for (const root of ROOTS) await walk(path.join(REPO_ROOT, root), files)
  const hits: Hit[] = []
  for (const abs of files) {
    hits.push(...scanSource(path.relative(REPO_ROOT, abs), await fs.readFile(abs, "utf8")))
  }
  return hits
}

describe("client error messages go through clientErrorMessage", () => {
  it("no toast.error or error display reads a raw error .message", async () => {
    const hits = await scanAll()
    if (hits.length > 0) {
      const detail = hits.map((h) => `  ${h.file}:${h.line}  ${h.text}`).join("\n")
      throw new Error(`In production a thrown server-action error reaches the client as an opaque
digest ("Minified React error #441", "An error occurred in the Server Components render").
Show it through clientErrorMessage(err, "<what failed>") from @/lib/action-result instead of
reading err.message:\n${detail}`)
    }
    expect(hits).toEqual([])
  })

  it("every allowlist entry is used and gives a reason", async () => {
    USED_ALLOWLIST.clear()
    await scanAll()
    for (const [key, reason] of ALLOWLIST) {
      expect(USED_ALLOWLIST.has(key) ? key : `unused: ${key}`).toBe(key)
      expect(reason.trim()).not.toBe("")
    }
  })

  it("flags toast.error(err.message)", () => {
    expect(scanSource("x.tsx", `toast.error(err.message)`)).toHaveLength(1)
  })

  it("flags a template reading err.message inside toast.error", () => {
    expect(scanSource("x.tsx", "toast.error(`Could not save: ${err.message}`)")).toHaveLength(1)
  })

  it("flags err instanceof Error ? err.message : fallback anywhere", () => {
    expect(scanSource("x.tsx", `setError(err instanceof Error ? err.message : "Failed")`)).toHaveLength(1)
  })

  it("flags e.message || fallback", () => {
    expect(scanSource("x.tsx", `toast.error(e.message || "Failed")`)).toHaveLength(1)
  })

  it("flags query.error.message in toast.error", () => {
    expect(scanSource("x.tsx", `toast.error(query.error.message)`)).toHaveLength(1)
  })

  it("accepts clientErrorMessage", () => {
    expect(scanSource("x.tsx", `toast.error(clientErrorMessage(err, "Failed"))`)).toEqual([])
  })

  it("accepts a zod issue message", () => {
    expect(scanSource("x.tsx", `toast.error(parsed.error.issues[0]?.message ?? "Invalid")`)).toEqual([])
  })

  it("accepts a non-error message in another toast", () => {
    expect(scanSource("x.tsx", `toast.info(summary.message)`)).toEqual([])
  })
})
