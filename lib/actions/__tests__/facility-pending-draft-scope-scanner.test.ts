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
const RELATION_NAMES = new Set(["pendingContracts"])
const RAW_SQL = /\b(from|join|update|into)\s+"?pending_contract"?(?![a-z0-9_])/i
const FACILITY_SCOPE = /\b(facilityVisiblePendingContractWhere|FACILITY_HIDDEN_PENDING_STATUSES)\b/
const VENDOR_DIVISION_SCOPE = /\bpendingContractDivisionVisibleWhere\b/
const VENDOR_GATE = /\b(requireVendor|requireVendorDivisionScope)\s*\(/

const ALLOWLIST: Record<string, string> = {
  "lib/actions/contracts/document-attach.ts:deleteContractDocument":
    "counts every submission that still references a storage key before deleting the object; a draft's reference must keep the file, and nothing is returned to the caller",
  "lib/query-keys.ts:<module>": "TanStack query-key factory namespace, not a database read",
  "lib/admin/tenant-delete.ts:<module>":
    "admin tenant-delete guard: counts every submission (drafts included) that blocks deleting a vendor or facility; admin-only, returns a count",
  "lib/actions/admin/vendor-divisions.ts:adminListVendorDivisions":
    "admin division list behind requireAdmin: counts submissions (drafts included) per division so the admin sees what blocks a delete; returns a count only, never a submission",
  "lib/divisions/delete-guard.ts:assertDivisionsDeletable":
    "vendor division delete guard: a draft pointing at the division must block the delete; called from vendor admin actions, returns counts for the caller's own vendor",
}

interface Site {
  file: string
  fn: string
  line: number
  kind: "delegate" | "relation" | "sql"
  text: string
  gated: boolean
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

function isFunctionLike(n: ts.Node): n is ts.FunctionLikeDeclaration {
  return (
    ts.isFunctionDeclaration(n) ||
    ts.isMethodDeclaration(n) ||
    ts.isArrowFunction(n) ||
    ts.isFunctionExpression(n)
  )
}

function nameOf(n: ts.FunctionLikeDeclaration): string | null {
  if ((ts.isFunctionDeclaration(n) || ts.isMethodDeclaration(n)) && n.name) return n.name.getText()
  if (ts.isVariableDeclaration(n.parent) && ts.isIdentifier(n.parent.name)) return n.parent.name.text
  if (ts.isPropertyAssignment(n.parent)) return n.parent.name.getText()
  return null
}

function enclosing(node: ts.Node): { fn: string; gated: boolean } {
  let fn: string | null = null
  let anyFunction = false
  let gated = false
  for (let cur: ts.Node | undefined = node.parent; cur; cur = cur.parent) {
    if (isFunctionLike(cur)) {
      anyFunction = true
      if (cur.body && VENDOR_GATE.test(cur.body.getText())) gated = true
      if (fn === null) fn = nameOf(cur)
    }
  }
  return { fn: fn ?? (anyFunction ? "<anonymous>" : "<module>"), gated }
}

export function scanSource(file: string, text: string): Site[] {
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true)
  const sites: Site[] = []
  const add = (node: ts.Node, kind: Site["kind"], siteText: string) => {
    const { fn, gated } = enclosing(node)
    sites.push({
      file,
      fn,
      line: sf.getLineAndCharacterOfPosition(node.getStart()).line + 1,
      kind,
      text: siteText,
      gated,
    })
  }
  const visit = (n: ts.Node) => {
    if (
      ts.isCallExpression(n) &&
      ts.isPropertyAccessExpression(n.expression) &&
      READ_METHODS.has(n.expression.name.text) &&
      ts.isPropertyAccessExpression(n.expression.expression) &&
      n.expression.expression.name.text === "pendingContract"
    ) {
      add(n, "delegate", n.arguments.map((a) => a.getText()).join(","))
    } else if (
      (ts.isPropertyAssignment(n) || ts.isShorthandPropertyAssignment(n)) &&
      RELATION_NAMES.has(n.name.getText())
    ) {
      add(n, "relation", n.getText())
    } else if (
      (ts.isNoSubstitutionTemplateLiteral(n) || ts.isTemplateExpression(n) || ts.isStringLiteral(n)) &&
      RAW_SQL.test(n.getText())
    ) {
      add(n, "sql", n.getText())
    }
    ts.forEachChild(n, visit)
  }
  visit(sf)
  return sites
}

export function isAccepted(site: Site): boolean {
  return site.gated || FACILITY_SCOPE.test(site.text) || VENDOR_DIVISION_SCOPE.test(site.text)
}

async function allSites(): Promise<Site[]> {
  const files: string[] = []
  for (const root of SCAN_ROOTS) await walk(path.join(REPO_ROOT, root), files)
  const sites: Site[] = []
  for (const file of files) {
    const text = await fs.readFile(file, "utf8")
    if (!/pendingContract|pending_contract/.test(text)) continue
    sites.push(...scanSource(path.relative(REPO_ROOT, file), text))
  }
  return sites
}

const key = (s: Pick<Site, "file" | "fn">) => `${s.file}:${s.fn}`

describe("every PendingContract read hides vendor drafts from facilities", () => {
  it("each read is vendor-gated, scoped with a draft-hiding or vendor-division helper, or allowlisted", async () => {
    const sites = await allSites()
    expect(sites.length).toBeGreaterThan(20)
    const unaccepted = sites
      .filter((s) => !isAccepted(s) && !(key(s) in ALLOWLIST))
      .map((s) => `${s.file}:${s.line} ${s.fn} (${s.kind})`)
    expect(unaccepted).toEqual([])
  })

  it("every allowlist entry is still used and gives a reason", async () => {
    const sites = await allSites()
    const used = new Set(sites.filter((s) => !isAccepted(s)).map(key))
    const stale = Object.keys(ALLOWLIST).filter((k) => !used.has(k))
    expect(stale).toEqual([])
    for (const reason of Object.values(ALLOWLIST)) expect(reason.length).toBeGreaterThan(20)
  })

  it("the document-access check scopes the facility branch", async () => {
    const text = await fs.readFile(path.join(REPO_ROOT, "lib/actions/uploads.ts"), "utf8")
    expect(text).toMatch(/facilityId\s*\?\s*facilityVisiblePendingContractWhere\(facilityId\)/)
  })

  it("self-test: delegate reads are checked one by one", () => {
    const src = `
      export async function listForFacility() {
        const { facility } = await requireFacility()
        const a = await prisma.pendingContract.count({ where: facilityVisiblePendingContractWhere(facility.id) })
        const b = await prisma.pendingContract.findMany({ where: { facilityId: facility.id } })
        return [a, b]
      }`
    const sites = scanSource("x.ts", src)
    expect(sites.map((s) => [s.line, isAccepted(s)])).toEqual([
      [4, true],
      [5, false],
    ])
  })

  it("self-test: relation reads, _count and raw SQL are sites; vendor gates accept", () => {
    const src = `
      export async function facilityCounts(id: string) {
        return prisma.facility.findUnique({
          where: { id },
          select: { _count: { select: { pendingContracts: true } } },
        })
      }
      export async function raw(id: string) {
        return prisma.$queryRaw\`SELECT * FROM pending_contract WHERE "facilityId" = \${id}\`
      }
      export function label() {
        return "pending_contract_submitted"
      }
      export async function vendorList() {
        const { vendor } = await requireVendor()
        return prisma.pendingContract.findMany({ where: { vendorId: vendor.id } })
      }`
    const sites = scanSource("y.ts", src)
    expect(sites.map((s) => [s.fn, s.kind, isAccepted(s)])).toEqual([
      ["facilityCounts", "relation", false],
      ["raw", "sql", false],
      ["vendorList", "delegate", true],
    ])
  })

  it("self-test: a draft-hiding relation filter is accepted", () => {
    const src = `
      export function related(vendorId: string) {
        return { pendingContracts: { some: { vendorId, status: { notIn: [...FACILITY_HIDDEN_PENDING_STATUSES] } } } }
      }`
    expect(scanSource("z.ts", src).map(isAccepted)).toEqual([true])
  })
})
