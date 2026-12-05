import { describe, it, expect } from "vitest"
import { promises as fs } from "fs"
import path from "path"
import ts from "@typescript/typescript6"

const REPO_ROOT = path.resolve(__dirname, "../../..")
const SCAN_ROOTS = ["lib", "app"]
const READ_METHODS = new Set([
  "findMany",
  "findFirst",
  "findFirstOrThrow",
  "findUnique",
  "findUniqueOrThrow",
  "count",
  "aggregate",
  "groupBy",
])
const FACILITY_GATES = /\brequireFacility\s*\(/
const SCOPE_HELPER = "facilityVisiblePendingContractWhere"
const NOT_A_FACILITY_READ: Record<string, string> = {
  "lib/actions/contracts/document-attach.ts:deleteContractDocument":
    "counts every submission that still references a storage key before deleting the object; a draft's reference must keep the file, and nothing is returned to the caller",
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

function functionName(node: ts.Node): string {
  if ((ts.isFunctionDeclaration(node) || ts.isMethodDeclaration(node)) && node.name) {
    return node.name.getText()
  }
  if (ts.isVariableDeclaration(node.parent) && ts.isIdentifier(node.parent.name)) {
    return node.parent.name.text
  }
  return "<anonymous>"
}

function readsPendingContract(node: ts.Node): ts.CallExpression | null {
  let found: ts.CallExpression | null = null
  const visit = (n: ts.Node) => {
    if (found) return
    if (
      ts.isCallExpression(n) &&
      ts.isPropertyAccessExpression(n.expression) &&
      READ_METHODS.has(n.expression.name.text) &&
      ts.isPropertyAccessExpression(n.expression.expression) &&
      n.expression.expression.name.text === "pendingContract"
    ) {
      found = n
      return
    }
    ts.forEachChild(n, visit)
  }
  visit(node)
  return found
}

export function scanSource(file: string, text: string): Violation[] {
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true)
  const violations: Violation[] = []
  const visit = (node: ts.Node) => {
    if (
      (ts.isFunctionDeclaration(node) ||
        ts.isMethodDeclaration(node) ||
        ts.isArrowFunction(node) ||
        ts.isFunctionExpression(node)) &&
      node.body
    ) {
      const body = node.body.getText()
      if (FACILITY_GATES.test(body) && !body.includes(SCOPE_HELPER)) {
        const read = readsPendingContract(node.body)
        if (read) {
          violations.push({
            file,
            fn: functionName(node),
            line: sf.getLineAndCharacterOfPosition(read.getStart()).line + 1,
          })
        }
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(sf)
  return violations
}

describe("facility reads of PendingContract hide vendor drafts", () => {
  it("every facility-gated function that reads pendingContract scopes it with facilityVisiblePendingContractWhere", async () => {
    const files: string[] = []
    for (const root of SCAN_ROOTS) await walk(path.join(REPO_ROOT, root), files)
    const found: Violation[] = []
    for (const file of files) {
      const text = await fs.readFile(file, "utf8")
      if (!text.includes("pendingContract")) continue
      found.push(...scanSource(path.relative(REPO_ROOT, file), text))
    }
    const key = (v: Violation) => `${v.file}:${v.fn}`
    expect(found.filter((v) => !(key(v) in NOT_A_FACILITY_READ))).toEqual([])
    const stale = Object.keys(NOT_A_FACILITY_READ).filter((k) => !found.some((v) => key(v) === k))
    expect(stale).toEqual([])
  })

  it("the document-access check scopes the facility branch the same way", async () => {
    const text = await fs.readFile(path.join(REPO_ROOT, "lib/actions/uploads.ts"), "utf8")
    expect(text).toMatch(/facilityId\s*\?\s*facilityVisiblePendingContractWhere\(facilityId\)/)
  })

  it("self-test: flags a facility read without the helper and accepts one with it", () => {
    const bad = `
      export async function listForFacility() {
        const { facility } = await requireFacility()
        return prisma.pendingContract.findMany({ where: { facilityId: facility.id } })
      }`
    const good = `
      export async function listForFacility() {
        const { facility } = await requireFacility()
        return prisma.pendingContract.count({ where: facilityVisiblePendingContractWhere(facility.id) })
      }`
    const vendor = `
      export async function listForVendor() {
        const { vendor } = await requireVendor()
        return prisma.pendingContract.findMany({ where: { vendorId: vendor.id } })
      }`
    expect(scanSource("bad.ts", bad)).toEqual([{ file: "bad.ts", fn: "listForFacility", line: 4 }])
    expect(scanSource("good.ts", good)).toEqual([])
    expect(scanSource("vendor.ts", vendor)).toEqual([])
  })
})
