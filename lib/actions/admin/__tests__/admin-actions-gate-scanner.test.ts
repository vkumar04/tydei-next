import { describe, it, expect } from "vitest"
import { promises as fs } from "fs"
import path from "path"
import ts from "@typescript/typescript6"

const ADMIN_DIR = path.resolve(__dirname, "..")

interface Fn {
  name: string
  exported: boolean
  body: ts.Node
}

function isExported(node: ts.Node): boolean {
  return (
    ts.canHaveModifiers(node) &&
    (ts.getModifiers(node) ?? []).some((m) => m.kind === ts.SyntaxKind.ExportKeyword)
  )
}

function functions(sf: ts.SourceFile): Fn[] {
  const out: Fn[] = []
  for (const stmt of sf.statements) {
    if (ts.isFunctionDeclaration(stmt) && stmt.name && stmt.body) {
      out.push({ name: stmt.name.text, exported: isExported(stmt), body: stmt.body })
    } else if (ts.isVariableStatement(stmt)) {
      for (const decl of stmt.declarationList.declarations) {
        const init = decl.initializer
        if (init && ts.isIdentifier(decl.name) && (ts.isArrowFunction(init) || ts.isFunctionExpression(init))) {
          out.push({ name: decl.name.text, exported: isExported(stmt), body: init.body })
        }
      }
    }
  }
  return out
}

function exportedNonFunctionValues(sf: ts.SourceFile): string[] {
  const out: string[] = []
  for (const stmt of sf.statements) {
    if (!ts.isVariableStatement(stmt) || !isExported(stmt)) continue
    for (const decl of stmt.declarationList.declarations) {
      const init = decl.initializer
      if (!init || !(ts.isArrowFunction(init) || ts.isFunctionExpression(init))) {
        out.push(decl.name.getText(sf))
      }
    }
  }
  return out
}

function firstIndex(node: ts.Node, sf: ts.SourceFile, test: (n: ts.Node) => boolean): number {
  let found = -1
  const visit = (n: ts.Node): void => {
    if (found >= 0) return
    if (test(n)) {
      found = n.getStart(sf)
      return
    }
    ts.forEachChild(n, visit)
  }
  visit(node)
  return found
}

const isRequireAdminCall = (n: ts.Node): boolean =>
  ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === "requireAdmin"

const isPrismaAccess = (n: ts.Node): boolean =>
  ts.isPropertyAccessExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === "prisma"

function calledNames(node: ts.Node): Set<string> {
  const out = new Set<string>()
  const visit = (n: ts.Node): void => {
    if (ts.isCallExpression(n)) {
      const e = n.expression
      if (ts.isIdentifier(e)) out.add(e.text)
      else if (ts.isPropertyAccessExpression(e)) out.add(e.name.text)
    }
    ts.forEachChild(n, visit)
  }
  visit(node)
  return out
}

async function adminFiles(): Promise<{ rel: string; text: string; sf: ts.SourceFile }[]> {
  const names = (await fs.readdir(ADMIN_DIR)).filter((n) => n.endsWith(".ts"))
  return Promise.all(
    names.map(async (n) => {
      const text = await fs.readFile(path.join(ADMIN_DIR, n), "utf8")
      return { rel: n, text, sf: ts.createSourceFile(n, text, ts.ScriptTarget.Latest, true) }
    }),
  )
}

function gatedBy(fns: Fn[], gate: string): (name: string) => boolean {
  const calls = new Map(fns.map((f) => [f.name, calledNames(f.body)]))
  const check = (name: string, seen: Set<string>): boolean => {
    const c = calls.get(name)
    if (!c || seen.has(name)) return false
    seen.add(name)
    if (c.has(gate)) return true
    return [...c].some((callee) => check(callee, seen))
  }
  return (name) => check(name, new Set())
}

describe("admin action scanner", () => {
  it("every exported server action under lib/actions/admin calls requireAdmin", async () => {
    const missing: string[] = []
    for (const file of await adminFiles()) {
      if (!/^\s*["']use server["']/.test(file.text)) continue
      const fns = functions(file.sf)
      const gated = gatedBy(fns, "requireAdmin")
      for (const f of fns) if (f.exported && !gated(f.name)) missing.push(`${file.rel}: ${f.name}`)
    }
    expect(missing).toEqual([])
  })

  it("every exported action calls requireAdmin before its first Prisma call, and exports only functions", async () => {
    const lateGate: string[] = []
    const nonFunctions: string[] = []
    for (const file of await adminFiles()) {
      if (!/^\s*["']use server["']/.test(file.text)) continue
      for (const name of exportedNonFunctionValues(file.sf)) nonFunctions.push(`${file.rel}: ${name}`)
      for (const f of functions(file.sf)) {
        if (!f.exported) continue
        const prismaAt = firstIndex(f.body, file.sf, isPrismaAccess)
        if (prismaAt < 0) continue
        const gateAt = firstIndex(f.body, file.sf, isRequireAdminCall)
        if (gateAt < 0 || gateAt > prismaAt) lateGate.push(`${file.rel}: ${f.name}`)
      }
    }
    expect(nonFunctions).toEqual([])
    expect(lateGate).toEqual([])
  })

  it("no admin payor-contract action writes cptRates except through the payor-contract-writes helpers", async () => {
    const file = (await adminFiles()).find((f) => f.rel === "payor-contracts.ts")
    expect(file).toBeDefined()
    if (!file) return
    const offenders: string[] = []
    const visit = (n: ts.Node, inWrite: boolean): void => {
      let write = inWrite
      if (ts.isCallExpression(n)) {
        const e = n.expression
        const name = ts.isPropertyAccessExpression(e) ? e.name.text : ts.isIdentifier(e) ? e.text : ""
        if (["update", "updateMany", "upsert", "$executeRaw", "$executeRawUnsafe"].includes(name)) write = true
      }
      if (write && ts.isPropertyAssignment(n) && n.name.getText(file.sf) === "cptRates") {
        offenders.push(`line ${file.sf.getLineAndCharacterOfPosition(n.getStart(file.sf)).line + 1}`)
      }
      if (
        ts.isBinaryExpression(n) &&
        n.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
        ts.isPropertyAccessExpression(n.left) &&
        n.left.name.text === "cptRates"
      ) {
        offenders.push(`line ${file.sf.getLineAndCharacterOfPosition(n.getStart(file.sf)).line + 1}`)
      }
      if (write && ts.isTemplateLiteral(n) && /cptRates/.test(n.getText(file.sf))) {
        offenders.push(`line ${file.sf.getLineAndCharacterOfPosition(n.getStart(file.sf)).line + 1}`)
      }
      ts.forEachChild(n, (c) => visit(c, write))
    }
    visit(file.sf, false)
    expect(offenders).toEqual([])
  })

  it("admin division actions take the vendor from their input, never the session vendor", async () => {
    const file = (await adminFiles()).find((f) => f.rel === "vendor-divisions.ts")
    expect(file).toBeDefined()
    if (!file) return
    const fileCalls = calledNames(file.sf)
    const banned = ["requireVendor", "requireVendorDivisionScope", "setVendorDivisions"].filter(
      (name) => fileCalls.has(name) || new RegExp(`\\b${name}\\b`).test(file.text),
    )
    expect(banned).toEqual([])
    const unguardedDeletes = functions(file.sf)
      .filter((f) => {
        const calls = calledNames(f.body)
        return (calls.has("deleteMany") || calls.has("delete")) && !calls.has("assertDivisionsDeletable")
      })
      .map((f) => f.name)
    expect(unguardedDeletes).toEqual([])
  })

  it("admin CPT rate writes go through importPayorCptRatesAtomically", async () => {
    const file = (await adminFiles()).find((f) => f.rel === "payor-contracts.ts")
    expect(file).toBeDefined()
    if (!file) return
    const fns = functions(file.sf)
    const importFn = fns.find((f) => f.name === "importCPTRates")
    const previewFn = fns.find((f) => f.name === "previewCPTRateFile")
    expect(importFn && calledNames(importFn.body).has("importPayorCptRatesAtomically")).toBe(true)
    const removeFn = fns.find((f) => f.name === "adminDeletePayorContractRate")
    expect(removeFn && calledNames(removeFn.body).has("removePayorCptRateAtomically")).toBe(true)
    expect(previewFn).toBeDefined()
    if (!previewFn) return
    const previewCalls = calledNames(previewFn.body)
    expect(previewCalls.has("parseXlsxMatrixBounded")).toBe(true)
    const writes = ["update", "updateMany", "create", "delete", "$transaction"].filter((w) =>
      previewCalls.has(w),
    )
    expect(writes).toEqual([])
  })
})
