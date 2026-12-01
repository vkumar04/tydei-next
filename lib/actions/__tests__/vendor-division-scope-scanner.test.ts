import { describe, it, expect } from "vitest"
import { readdirSync, readFileSync, statSync } from "node:fs"
import { join, relative } from "node:path"
import ts from "@typescript/typescript6"

const ROOT = join(import.meta.dirname, "..", "..", "..")
const SCAN_DIRS = ["lib", "app"].map((d) => join(ROOT, d))
const SKIP_DIRS = new Set(["node_modules", ".next", "__tests__", "generated", ".worktrees", ".claude"])
const HELPER_FILE = "lib/actions/contracts-vendor-auth.ts"

const READ_OPS =
  "findMany|findFirst|findFirstOrThrow|findUnique|findUniqueOrThrow|count|aggregate|groupBy"

const MODEL_HELPERS: Record<string, string[]> = {
  contract: [
    "contractsOwnedByVendor",
    "contractOwnershipWhereVendor",
    "contractsPrimaryOwnedByVendor",
    "primaryContractOwnershipWhereVendor",
  ],
  pendingContract: ["pendingContractDivisionVisibleWhere", "divisionScopeWhere"],
  vendorCogRecord: ["vendorCogScopedByDivisions", "divisionScopeWhere"],
}

const DIVISION_ARG_HELPERS: Record<string, number> = {
  contractsOwnedByVendor: 2,
  contractOwnershipWhereVendor: 3,
  contractsPrimaryOwnedByVendor: 2,
  primaryContractOwnershipWhereVendor: 3,
  invoiceDivisionVisibleWhere: 2,
  contractDivisionVisibleSql: 3,
}

const INVOICE_HELPERS = ["invoiceDivisionVisibleWhere"]
const RAW_SQL_HELPERS = ["contractDivisionVisibleSql"]

const OWNERSHIP_HELPERS = [
  "contractsOwnedByVendor",
  "contractOwnershipWhereVendor",
  "contractsPrimaryOwnedByVendor",
  "primaryContractOwnershipWhereVendor",
  "invoiceDivisionVisibleWhere",
  "contractsOwnedByFacility",
  "contractOwnershipWhere",
  "vendorOwnershipWhere",
  "contractDivisionVisibleWhere",
  "pendingContractDivisionVisibleWhere",
  "optionalContractVisibleWhere",
  "scopeContractWhereToFacility",
]

const WIDE_HELPERS = new Set(["contractsOwnedByVendor", "contractOwnershipWhereVendor"])

const WIDE_HELPER_ALLOWLIST: Record<string, string> = {
  "lib/actions/search.ts#globalSearch": "contract search hits show name, number and status only",
  "lib/actions/vendor-contracts.ts#getVendorContracts":
    "contract list and counts; money is summed over the primary scope and non-primary rows are redacted",
  "lib/actions/vendor-dashboard.ts#computeVendorDashboardStats":
    "contract and facility counts; value and rebate sums use the primary scope",
  "lib/actions/vendor-dashboard.ts#getVendorContractStatusBreakdown": "status counts only",
  "lib/actions/vendor-dashboard.ts#getVendorRecentContracts": "name, status and facility list",
  "lib/actions/vendor-analytics.ts#getVendorMarketShare": "active contract count only",
  "lib/actions/vendor-analytics.ts#getVendorPerformance":
    "contract and facility counts; rebate and target sums use the primary scope",
  "lib/actions/vendor-purchase-orders.ts#getVendorFacilities": "facility picker list",
  "lib/actions/vendor-purchase-orders.ts#createVendorPurchaseOrder":
    "relationship check before a vendor writes its own PO; returns facility ids only",
  "lib/actions/vendor-invoices.ts#submitVendorInvoice": "relationship count before a vendor writes its own invoice",
  "lib/actions/change-proposals.ts#getChangeProposal": "the vendor's own proposal, gated on contract visibility",
  "lib/actions/change-proposals.ts#getVendorChangeProposals": "the vendor's own proposals, gated on contract visibility",
  "lib/actions/change-proposals.ts#withdrawChangeProposal": "withdraws the vendor's own proposal",
  "lib/actions/renewals/notes.ts#listRenewalNotesForVendor": "renewal notes timeline, no financial fields",
  "lib/actions/vendor-reports/contracts-list.ts#getVendorReportContracts": "report contract picker list",
  "lib/ai/tools.ts#getMarketShareAnalysis": "relationship count before the primary-scoped spend read",
  "lib/ai/tools.ts#getAlertsSummary": "alert counts by type and severity",
  "lib/cog/vendor-cog-recompute.ts#recomputeMatchStatusesForVendorCog":
    "matches the vendor's own COG lines against contract SKUs it sells under",
}

const VENDOR_SIDE_MARKERS = [
  /\brequireVendor\s*\(/,
  /\brequireVendorDivisionScope\s*\(/,
  /\bctx\.vendorId\b/,
  /organization\??\.vendor\b/,
]

interface Violation {
  file: string
  line: number
  rule: string
  snippet: string
}

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    if (SKIP_DIRS.has(entry)) continue
    const full = join(dir, entry)
    if (statSync(full).isDirectory()) walk(full, out)
    else if (/\.tsx?$/.test(entry) && !/\.test\.tsx?$/.test(entry)) out.push(full)
  }
  return out
}

function lineOf(src: string, index: number): number {
  return src.slice(0, index).split("\n").length
}

function matchClose(src: string, openIndex: number): number {
  const open = src[openIndex]
  const close = open === "(" ? ")" : open === "{" ? "}" : "]"
  let depth = 0
  for (let i = openIndex; i < src.length; i++) {
    const ch = src[i]
    if (ch === open) depth++
    else if (ch === close) {
      depth--
      if (depth === 0) return i
    }
  }
  return src.length - 1
}

function splitTopLevel(args: string): string[] {
  const parts: string[] = []
  let depth = 0
  let current = ""
  for (const ch of args) {
    if ("([{".includes(ch)) depth++
    else if (")]}".includes(ch)) depth--
    if (ch === "," && depth === 0) {
      parts.push(current)
      current = ""
    } else current += ch
  }
  if (current.trim() !== "") parts.push(current)
  return parts.map((p) => p.trim())
}

function enclosingFunctionStart(src: string, index: number): number {
  const before = src.slice(0, index)
  const patterns = [
    /\n(export\s+)?(async\s+)?function\s+[A-Za-z0-9_$]+/g,
    /\n\s+execute:\s*async/g,
  ]
  let best = 0
  for (const re of patterns) {
    let m: RegExpExecArray | null
    while ((m = re.exec(before))) best = Math.max(best, m.index)
  }
  return best
}

function enclosingFunctionRegion(src: string, index: number): string {
  const start = enclosingFunctionStart(src, index)
  const open = src.indexOf("{", src.indexOf(")", start))
  if (open < 0 || open > index) return src.slice(start, index)
  return src.slice(start, matchClose(src, open) + 1)
}

function scopeIdentifiers(src: string, helpers: string[]): Set<string> {
  const known = new Set<string>()
  const decls: { name: string; init: string }[] = []
  const re = /\b(?:const|let)\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*(?::[^=\n]+)?=\s*/g
  let m: RegExpExecArray | null
  while ((m = re.exec(src))) {
    const start = m.index + m[0].length
    let depth = 0
    let end = start
    for (; end < src.length; end++) {
      const ch = src[end]
      if ("([{".includes(ch)) depth++
      else if (")]}".includes(ch)) {
        if (depth === 0) break
        depth--
      } else if (ch === "\n" && depth === 0 && !/^\s*[?:.|&]/.test(src.slice(end + 1, end + 40))) break
    }
    decls.push({ name: m[1], init: src.slice(start, end) })
  }
  let changed = true
  while (changed) {
    changed = false
    for (const d of decls) {
      if (known.has(d.name)) continue
      if (/\b(await|prisma|tx)\b/.test(d.init)) continue
      const refs =
        helpers.some((h) => d.init.includes(`${h}(`)) ||
        Array.from(known).some((k) => new RegExp(`\\b${k}\\b`).test(d.init))
      if (refs) {
        known.add(d.name)
        changed = true
      }
    }
  }
  return known
}

function vendorKeyedIdentifiers(src: string): Set<string> {
  const out = new Set<string>()
  const decls: { name: string; init: string }[] = []
  const re = /\b(?:const|let)\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*(?::[^=\n]+)?=\s*([^\n]*)/g
  let m: RegExpExecArray | null
  while ((m = re.exec(src))) decls.push({ name: m[1], init: m[2] })
  const direct = /\{\s*vendorId\s*[},]|\bvendorId:\s*(?:vendor\.id|vendorId|ctx\.vendorId)\b/
  let changed = true
  while (changed) {
    changed = false
    for (const d of decls) {
      if (out.has(d.name)) continue
      const keyed =
        direct.test(d.init) ||
        Array.from(out).some((k) => new RegExp(`\\b${k}\\b`).test(d.init))
      if (keyed) {
        out.add(d.name)
        changed = true
      }
    }
  }
  return out
}

export function scanSource(file: string, src: string): Violation[] {
  const out: Violation[] = []
  const push = (index: number, rule: string, snippet: string) =>
    out.push({ file, line: lineOf(src, index), rule, snippet: snippet.slice(0, 160) })

  if (file !== HELPER_FILE) {
    const callRe = new RegExp(
      `(?<![A-Za-z0-9_$.])(${Object.keys(DIVISION_ARG_HELPERS).join("|")})\\s*\\(`,
      "g",
    )
    let m: RegExpExecArray | null
    while ((m = callRe.exec(src))) {
      const pre = src.slice(Math.max(0, m.index - 20), m.index)
      if (/function\s+$/.test(pre)) continue
      const open = m.index + m[0].length - 1
      const args = splitTopLevel(src.slice(open + 1, matchClose(src, open)))
      const expected = DIVISION_ARG_HELPERS[m[1]]
      if (args.length !== expected || args[expected - 1] === "undefined") {
        push(m.index, "division-arg", src.slice(m.index, matchClose(src, open) + 1))
      }
    }

    const spreadRe = new RegExp(
      `\\.\\.\\.\\s*(${OWNERSHIP_HELPERS.join("|")})\\s*\\(`,
      "g",
    )
    const allHelpers = Object.values(MODEL_HELPERS).flat().concat(OWNERSHIP_HELPERS)
    const scopeVars = scopeIdentifiers(src, allHelpers)
    const spreadVarRe = scopeVars.size
      ? new RegExp(`\\.\\.\\.\\s*(${Array.from(scopeVars).join("|")})\\b(?!\\s*\\.)`, "g")
      : null
    for (const re of [spreadRe, spreadVarRe]) {
      if (!re) continue
      while ((m = re.exec(src))) {
        let depth = 0
        let open = -1
        for (let i = m.index - 1; i >= 0; i--) {
          const ch = src[i]
          if (")]}".includes(ch)) depth++
          else if ("([{".includes(ch)) {
            if (depth === 0) {
              open = i
              break
            }
            depth--
          }
        }
        if (open < 0 || src[open] !== "{") continue
        const body = src.slice(open + 1, matchClose(src, open))
        let d = 0
        let flat = ""
        for (const ch of body) {
          if ("([{".includes(ch)) d++
          else if (")]}".includes(ch)) d--
          else if (d === 0) flat += ch
        }
        if (/(^|[\s,])(OR|AND)\s*:/.test(flat)) {
          push(m.index, "spread-beside-or-and", src.slice(open, open + 160))
        }
      }
    }
  }

  const vendorOnlyFile =
    /(^|\/)vendor-[^/]*\.ts$/.test(file) ||
    file.includes("/vendor-reports/") ||
    file.includes("/vendor-renewals/")

  for (const [model, helpers] of Object.entries(MODEL_HELPERS)) {
    const readRe = new RegExp(`\\b(?:prisma|tx)\\.${model}\\.(?:${READ_OPS})\\s*\\(`, "g")
    const scopeVars = scopeIdentifiers(src, helpers)
    let m: RegExpExecArray | null
    while ((m = readRe.exec(src))) {
      const region = enclosingFunctionRegion(src, m.index)
      const vendorSide =
        vendorOnlyFile || VENDOR_SIDE_MARKERS.some((re) => re.test(region))
      if (!vendorSide) continue
      const open = m.index + m[0].length - 1
      const args = src.slice(open + 1, matchClose(src, open))
      const viaHelper = helpers.some((h) => args.includes(`${h}(`))
      const viaVar = Array.from(scopeVars).some((v) => new RegExp(`\\b${v}\\b`).test(args))
      const viaDivisionScope = model !== "contract" && /\bdivisionScope\b/.test(args)
      if (viaHelper || viaVar || viaDivisionScope) continue
      const handRolled = /\bvendorId\b|\bvendor\.id\b|additionalVendorIds/.test(args)
      if (handRolled || vendorOnlyFile || model !== "contract") {
        push(m.index, `unscoped-vendor-${model}-read`, src.slice(m.index, m.index + 160))
      }
    }
  }

  const vendorKeyed = vendorKeyedIdentifiers(src)
  const invoiceScopeVars = scopeIdentifiers(src, INVOICE_HELPERS)
  const invoiceRe = new RegExp(`\\b(?:prisma|tx)\\.invoice\\.(?:${READ_OPS})\\s*\\(`, "g")
  let iv: RegExpExecArray | null
  while ((iv = invoiceRe.exec(src))) {
    const region = enclosingFunctionRegion(src, iv.index)
    if (!vendorOnlyFile && !VENDOR_SIDE_MARKERS.some((re) => re.test(region))) continue
    const open = iv.index + iv[0].length - 1
    const args = src.slice(open + 1, matchClose(src, open))
    const keyedByVendor =
      /\bvendorId\b|\bvendor\.id\b/.test(args) ||
      Array.from(vendorKeyed).some((v) => new RegExp(`\\b${v}\\b`).test(args))
    if (!keyedByVendor) continue
    const viaHelper = INVOICE_HELPERS.some((h) => args.includes(`${h}(`))
    const viaVar = Array.from(invoiceScopeVars).some((v) => new RegExp(`\\b${v}\\b`).test(args))
    if (!viaHelper && !viaVar) {
      push(iv.index, "unscoped-vendor-invoice-read", src.slice(iv.index, iv.index + 160))
    }
  }

  const rawScopeVars = scopeIdentifiers(src, RAW_SQL_HELPERS)
  for (const raw of rawSqlTemplates(file, src)) {
    const region = enclosingFunctionRegion(src, raw.index)
    if (!vendorOnlyFile && !VENDOR_SIDE_MARKERS.some((re) => re.test(region))) continue
    const body = raw.text
    const keyedByVendor = VENDOR_KEY_SQL.test(body)
    if (!keyedByVendor) continue
    const viaHelper = RAW_SQL_HELPERS.some((h) => body.includes(`${h}(`))
    const viaVar = Array.from(rawScopeVars).some((v) =>
      new RegExp(`\\$\\{\\s*${v}\\s*\\}`).test(body),
    )
    if (viaHelper || viaVar) continue
    if (CONTRACT_TABLE_SQL.test(body)) {
      push(raw.index, "unscoped-vendor-contract-raw-sql", body.slice(0, 160))
    } else if (PRICING_TABLE_SQL.test(body)) {
      push(raw.index, "unscoped-vendor-pricing-raw-sql", body.slice(0, 160))
    }
  }

  const nestedRe = /\bcontracts?:\s*\{\s*(?:some:\s*\{\s*)?(?:vendorId\b|OR:\s*\[\s*\{\s*vendorId\b)/g
  let n: RegExpExecArray | null
  while ((n = nestedRe.exec(src))) {
    const region = enclosingFunctionRegion(src, n.index)
    if (VENDOR_SIDE_MARKERS.some((re) => re.test(region))) {
      push(n.index, "hand-rolled-nested-contract-scope", src.slice(n.index, n.index + 120))
    }
  }

  if (file !== HELPER_FILE) {
    const handRe = /additionalVendorIds:\s*\{\s*has\b/g
    let h: RegExpExecArray | null
    while ((h = handRe.exec(src))) {
      const region = enclosingFunctionRegion(src, h.index)
      if (vendorOnlyFile || VENDOR_SIDE_MARKERS.some((re) => re.test(region))) {
        push(h.index, "hand-rolled-vendor-ownership", src.slice(Math.max(0, h.index - 60), h.index + 60))
      }
    }
  }

  if (file !== HELPER_FILE) {
    for (const call of wideHelperCalls(file, src)) {
      if (WIDE_HELPER_ALLOWLIST[call.key]) continue
      push(call.index, "wide-helper-not-allowlisted", `${call.key} ${call.helper}`)
    }
  }

  return out
}

const CONTRACT_TABLE_SQL = /\b(?:FROM|JOIN)\s+"?contract"?(?![_A-Za-z0-9])/i
const PRICING_TABLE_SQL = /\b(?:FROM|JOIN)\s+"?(?:contract_pricing|pricing_file)"?(?![_A-Za-z0-9])/i
const VENDOR_KEY_SQL =
  /"(?:vendorId|additionalVendorIds)"|\$\{\s*(?:vendor\.id|vendorId|ctx\.vendorId|sessionVendor\.id)\s*\}/

function parse(file: string, src: string): ts.SourceFile {
  return ts.createSourceFile(
    file,
    src,
    ts.ScriptTarget.Latest,
    true,
    file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  )
}

const RAW_TAGS = new Set(["$queryRaw", "$executeRaw"])
const RAW_CALLS = new Set(["$queryRaw", "$executeRaw", "$queryRawUnsafe", "$executeRawUnsafe"])

function calleeName(expr: ts.Expression): string | null {
  if (ts.isIdentifier(expr)) return expr.text
  if (ts.isPropertyAccessExpression(expr)) return expr.name.text
  return null
}

function isPrismaSqlTag(expr: ts.Expression): boolean {
  return (
    ts.isPropertyAccessExpression(expr) &&
    expr.name.text === "sql" &&
    ts.isIdentifier(expr.expression) &&
    expr.expression.text === "Prisma"
  )
}

export function rawSqlTemplates(file: string, src: string): { index: number; text: string }[] {
  const sf = parse(file, src)
  const out: { index: number; text: string }[] = []
  const visit = (node: ts.Node, insideRaw: boolean) => {
    if (ts.isTaggedTemplateExpression(node)) {
      const name = calleeName(node.tag)
      const isRaw = name !== null && RAW_TAGS.has(name)
      if ((isRaw || isPrismaSqlTag(node.tag)) && !insideRaw) {
        out.push({ index: node.getStart(sf), text: node.template.getText(sf) })
        ts.forEachChild(node, (c) => visit(c, true))
        return
      }
    }
    if (ts.isCallExpression(node) && !insideRaw) {
      const name = calleeName(node.expression)
      if (name !== null && RAW_CALLS.has(name) && ts.isPropertyAccessExpression(node.expression)) {
        out.push({
          index: node.getStart(sf),
          text: node.arguments.map((a) => a.getText(sf)).join(", "),
        })
        ts.forEachChild(node, (c) => visit(c, true))
        return
      }
    }
    ts.forEachChild(node, (c) => visit(c, insideRaw))
  }
  visit(sf, false)
  return out
}

function propertyName(name: ts.PropertyName): string | null {
  if (ts.isIdentifier(name) || ts.isStringLiteral(name)) return name.text
  return null
}

function enclosingFunctionName(node: ts.Node): string {
  for (let cur: ts.Node | undefined = node.parent; cur; cur = cur.parent) {
    if ((ts.isFunctionDeclaration(cur) || ts.isMethodDeclaration(cur)) && cur.name) {
      return cur.name.getText()
    }
    if (ts.isPropertyAssignment(cur)) {
      const init = cur.initializer
      if (ts.isCallExpression(init) && calleeName(init.expression) === "tool") {
        return propertyName(cur.name) ?? "<anonymous>"
      }
    }
    if ((ts.isArrowFunction(cur) || ts.isFunctionExpression(cur)) && cur.parent) {
      const parent = cur.parent
      if (ts.isVariableDeclaration(parent) && ts.isIdentifier(parent.name)) return parent.name.text
    }
  }
  return "<module>"
}

export function wideHelperCalls(
  file: string,
  src: string,
): { key: string; helper: string; index: number }[] {
  if (!/contractsOwnedByVendor|contractOwnershipWhereVendor/.test(src)) return []
  const sf = parse(file, src)
  const out: { key: string; helper: string; index: number }[] = []
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
      const helper = node.expression.text
      if (WIDE_HELPERS.has(helper)) {
        out.push({
          key: `${file}#${enclosingFunctionName(node)}`,
          helper,
          index: node.getStart(sf),
        })
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(sf)
  return out
}

describe("vendor division-scope scanner", () => {
  const files = SCAN_DIRS.flatMap((d) => walk(d))

  it("every vendor-side contract / pending-contract / vendor-COG read is division-scoped through the helpers", () => {
    const violations = files.flatMap((full) => {
      const rel = relative(ROOT, full)
      return scanSource(rel, readFileSync(full, "utf8"))
    })
    expect(
      violations.map((v) => `${v.file}:${v.line} [${v.rule}] ${v.snippet.replace(/\s+/g, " ")}`),
    ).toEqual([])
  })

  it("every wide-helper allowlist entry still matches a call site", () => {
    const used = new Set(
      files.flatMap((full) => {
        const rel = relative(ROOT, full)
        return wideHelperCalls(rel, readFileSync(full, "utf8")).map((c) => c.key)
      }),
    )
    expect(Object.keys(WIDE_HELPER_ALLOWLIST).filter((k) => !used.has(k))).toEqual([])
  })

  describe("rule fixtures", () => {
    const fixture = (body: string) => `"use server"\n${body}`

    it("flags a bare vendorId contract read in a vendor-side action", () => {
      const v = scanSource(
        "lib/actions/x.ts",
        fixture(`export async function f() {
  const { vendor } = await requireVendor()
  return prisma.contract.findMany({ where: { vendorId: vendor.id } })
}`),
      )
      expect(v.map((x) => x.rule)).toContain("unscoped-vendor-contract-read")
    })

    it("flags a contractsOwnedByVendor call that drops or nulls the divisions", () => {
      const v = scanSource(
        "lib/actions/x.ts",
        fixture(`export async function f() {
  const { vendor } = await requireVendor()
  await prisma.contract.findMany({ where: contractsOwnedByVendor(vendor.id) })
  await prisma.contract.findMany({ where: contractsOwnedByVendor(vendor.id, undefined) })
}`),
      )
      expect(v.filter((x) => x.rule === "division-arg")).toHaveLength(2)
    })

    it("flags spreading an ownership helper beside a literal AND/OR key", () => {
      const v = scanSource(
        "lib/actions/x.ts",
        fixture(`export async function f() {
  const { vendor, divisionIds } = await requireVendorDivisionScope()
  return prisma.contract.count({
    where: { ...contractsOwnedByVendor(vendor.id, divisionIds), AND: [{ facilityId: "f" }] },
  })
}`),
      )
      expect(v.map((x) => x.rule)).toContain("spread-beside-or-and")
    })

    it("flags spreading a helper-derived variable beside a literal OR key", () => {
      const v = scanSource(
        "lib/actions/x.ts",
        fixture(`export async function f() {
  const { vendor, divisionIds } = await requireVendorDivisionScope()
  const scope = contractsOwnedByVendor(vendor.id, divisionIds)
  return prisma.contract.count({ where: { ...scope, OR: [{ name: "a" }] } })
}`),
      )
      expect(v.map((x) => x.rule)).toContain("spread-beside-or-and")
    })

    it("flags a hand-rolled nested contract filter and an unscoped pending read", () => {
      const v = scanSource(
        "lib/actions/x.ts",
        fixture(`export async function f() {
  const { vendor } = await requireVendor()
  await prisma.rebate.findMany({ where: { contract: { vendorId: vendor.id } } })
  await prisma.pendingContract.findMany({ where: { vendorId: vendor.id } })
}`),
      )
      expect(v.map((x) => x.rule)).toEqual(
        expect.arrayContaining([
          "hand-rolled-nested-contract-scope",
          "unscoped-vendor-pendingContract-read",
        ]),
      )
    })

    it("treats an AI tool execute block that uses ctx.vendorId as vendor-side", () => {
      const v = scanSource(
        "lib/ai/tools.ts",
        `export function buildVendorChatTools(ctx: Ctx) {
  return {
    t: tool({
      execute: async ({ contractId }) => {
        const c = await prisma.contract.findFirst({ where: { id: contractId, vendorId: ctx.vendorId } })
        return c
      },
    }),
  }
}`,
      )
      expect(v.map((x) => x.rule)).toContain("unscoped-vendor-contract-read")
    })

    it("flags a vendor-keyed invoice list read without the invoice division helper", () => {
      const v = scanSource(
        "lib/actions/invoices.ts",
        fixture(`export async function getInvoicesForVendor() {
  const { vendor } = await requireVendor()
  const conditions: Prisma.InvoiceWhereInput[] = [{ vendorId: vendor.id }]
  const where: Prisma.InvoiceWhereInput = conditions.length > 0 ? { AND: conditions } : {}
  return Promise.all([prisma.invoice.findMany({ where }), prisma.invoice.count({ where })])
}`),
      )
      expect(v.filter((x) => x.rule === "unscoped-vendor-invoice-read")).toHaveLength(2)
    })

    it("flags an invoice search that spreads a vendor-keyed scope object", () => {
      const v = scanSource(
        "lib/actions/search.ts",
        fixture(`export async function globalSearch(q: string) {
  const member = await prisma.member.findFirst({ include: { organization: { include: { vendor: true } } } })
  const vendorId = member?.organization?.vendor?.id
  const scope = vendorId ? { vendorId } : null
  return prisma.invoice.findMany({ where: { ...scope, OR: [{ invoiceNumber: q }] } })
}`),
      )
      expect(v.map((x) => x.rule)).toContain("unscoped-vendor-invoice-read")
    })

    it("accepts vendor invoice reads scoped through invoiceDivisionVisibleWhere", () => {
      const v = scanSource(
        "lib/actions/vendor-x.ts",
        fixture(`export async function f() {
  const { vendor, divisionIds } = await requireVendorDivisionScope()
  const visible = invoiceDivisionVisibleWhere(vendor.id, divisionIds)
  await prisma.invoice.findMany({ where: { AND: [{ vendorId: vendor.id }, visible] } })
  await prisma.invoice.findFirst({
    where: { AND: [{ vendorId: vendor.id }, invoiceDivisionVisibleWhere(vendor.id, divisionIds)] },
  })
}`),
      )
      expect(v).toEqual([])
    })

    it("flags vendor-side raw SQL that reads contracts by vendorId without the division predicate", () => {
      const src = fixture(`export async function f() {
  const { vendor } = await requireVendor()
  return prisma.$queryRaw<Row[]>\`
    SELECT cp."unitPrice" FROM contract ctr
    JOIN contract_pricing cp ON cp."contractId" = ctr.id
    WHERE ctr."vendorId" = \${vendor.id}
  \`
}`)
      expect(scanSource("lib/actions/analytics/x.ts", src).map((x) => x.rule)).toContain(
        "unscoped-vendor-contract-raw-sql",
      )
    })

    it("accepts raw SQL that interpolates contractDivisionVisibleSql, directly or via a variable", () => {
      const direct = fixture(`export async function f() {
  const { vendor, divisionIds } = await requireVendorDivisionScope()
  return prisma.$queryRaw<Row[]>\`
    SELECT 1 FROM contract ctr
    WHERE ctr."vendorId" = \${vendor.id} AND \${contractDivisionVisibleSql("ctr", vendor.id, divisionIds)}
  \`
}`)
      const viaVar = fixture(`export async function f() {
  const { vendor, divisionIds } = await requireVendorDivisionScope()
  const visible = contractDivisionVisibleSql("ctr", vendor.id, divisionIds)
  return prisma.$queryRaw<Array<{ n: bigint }>>\`
    SELECT COUNT(*) FROM contract ctr WHERE ctr."vendorId" = \${vendor.id} AND \${visible}
  \`
}`)
      expect(scanSource("lib/actions/analytics/x.ts", direct)).toEqual([])
      expect(scanSource("lib/actions/analytics/x.ts", viaVar)).toEqual([])
    })

    it("flags primary-vendor helpers called without the divisions", () => {
      const v = scanSource(
        "lib/actions/x.ts",
        fixture(`export async function f() {
  const { vendor } = await requireVendor()
  await prisma.contract.findFirst({ where: primaryContractOwnershipWhereVendor("c", vendor.id) })
  await prisma.contract.findMany({ where: contractsPrimaryOwnedByVendor(vendor.id, undefined) })
}`),
      )
      expect(v.filter((x) => x.rule === "division-arg")).toHaveLength(2)
    })

    it("accepts helper-scoped reads, helper-derived variables, and AND composition", () => {
      const v = scanSource(
        "lib/actions/vendor-x.ts",
        fixture(`export async function f() {
  const { vendor, divisionIds } = await requireVendorDivisionScope()
  const owned = contractsOwnedByVendor(vendor.id, divisionIds)
  const where = { AND: [owned, { status: "active" }] }
  await prisma.contract.findMany({ where })
  await prisma.contract.findFirst({ where: contractOwnershipWhereVendor("c", vendor.id, divisionIds) })
  await prisma.pendingContract.findMany({
    where: { AND: [{ vendorId: vendor.id }, pendingContractDivisionVisibleWhere(divisionIds)] },
  })
}`),
      )
      expect(v.filter((x) => x.rule !== "wide-helper-not-allowlisted")).toEqual([])
    })

    it("flags a wide-helper call in a function missing from the allowlist", () => {
      const v = scanSource(
        "lib/actions/vendor-x.ts",
        fixture(`export async function getVendorRebateTotals() {
  const { vendor, divisionIds } = await requireVendorDivisionScope()
  return prisma.rebate.findMany({ where: { contract: contractsOwnedByVendor(vendor.id, divisionIds) } })
}
export async function getVendorContractValue(id: string) {
  const { vendor, divisionIds } = await requireVendorDivisionScope()
  return prisma.contract.findFirst({ where: contractOwnershipWhereVendor(id, vendor.id, divisionIds) })
}`),
      )
      expect(
        v.filter((x) => x.rule === "wide-helper-not-allowlisted").map((x) => x.snippet),
      ).toEqual([
        "lib/actions/vendor-x.ts#getVendorRebateTotals contractsOwnedByVendor",
        "lib/actions/vendor-x.ts#getVendorContractValue contractOwnershipWhereVendor",
      ])
    })

    it("accepts the primary helpers anywhere and the wide helper in an allowlisted function", () => {
      const primary = scanSource(
        "lib/actions/vendor-x.ts",
        fixture(`export async function getVendorRebateTotals() {
  const { vendor, divisionIds } = await requireVendorDivisionScope()
  await prisma.contract.findFirst({ where: primaryContractOwnershipWhereVendor("c", vendor.id, divisionIds) })
  return prisma.rebate.findMany({ where: { contract: contractsPrimaryOwnedByVendor(vendor.id, divisionIds) } })
}`),
      )
      const allowed = scanSource(
        "lib/actions/search.ts",
        fixture(`export async function globalSearch(q: string) {
  const { vendor, divisionIds } = await requireVendorDivisionScope()
  return prisma.contract.findMany({ where: { AND: [contractsOwnedByVendor(vendor.id, divisionIds), { name: q }] } })
}`),
      )
      expect(primary).toEqual([])
      expect(allowed).toEqual([])
    })

    it("names an AI tool's execute block after the tool for the allowlist", () => {
      const calls = wideHelperCalls(
        "lib/ai/tools.ts",
        `export function buildVendorChatTools(ctx: Ctx) {
  return {
    getRebateLedger: tool({
      execute: async () => prisma.rebate.findMany({ where: { contract: contractsOwnedByVendor(ctx.vendorId, ctx.divisionIds) } }),
    }),
  }
}`,
      )
      expect(calls.map((c) => c.key)).toEqual(["lib/ai/tools.ts#getRebateLedger"])
    })

    it("reads the whole raw SQL template, including nested Prisma.sql fragments", () => {
      const src = fixture(`export async function f() {
  const { vendor } = await requireVendor()
  return prisma.$queryRaw<Row[]>\`
    SELECT 1 \${Prisma.sql\`FROM cog_record c\`}
    WHERE c.id IN (\${Prisma.sql\`SELECT ctr.id FROM contract ctr WHERE ctr."vendorId" = \${vendor.id}\`})
  \`
}`)
      expect(scanSource("lib/actions/analytics/x.ts", src).map((x) => x.rule)).toContain(
        "unscoped-vendor-contract-raw-sql",
      )
    })

    it("flags raw SQL keyed only by additionalVendorIds", () => {
      const src = fixture(`export async function f() {
  const { vendor } = await requireVendor()
  return prisma.$queryRaw<Row[]>\`
    SELECT 1 FROM contract ctr WHERE \${vendor.id} = ANY(ctr."additionalVendorIds")
  \`
}`)
      expect(scanSource("lib/actions/analytics/x.ts", src).map((x) => x.rule)).toContain(
        "unscoped-vendor-contract-raw-sql",
      )
    })

    it("flags SQL built in a Prisma.sql variable and passed to $queryRaw", () => {
      const src = fixture(`export async function f() {
  const { vendor } = await requireVendor()
  const q = Prisma.sql\`SELECT 1 FROM contract ctr WHERE ctr."vendorId" = \${vendor.id}\`
  return prisma.$queryRaw(q)
}`)
      expect(scanSource("lib/actions/analytics/x.ts", src).map((x) => x.rule)).toContain(
        "unscoped-vendor-contract-raw-sql",
      )
    })

    it("flags vendor-keyed raw SQL over contract_pricing or pricing_file without the division predicate", () => {
      const pricing = fixture(`export async function f() {
  const { vendor } = await requireVendor()
  return prisma.$queryRaw<Row[]>\`
    SELECT cp."unitPrice" FROM contract_pricing cp WHERE cp."contractId" IN (\${ids}) AND \${vendor.id} IS NOT NULL
  \`
}`)
      const file = fixture(`export async function f() {
  const { vendor } = await requireVendorDivisionScope()
  return prisma.$queryRaw<Row[]>\`
    SELECT pf.id FROM pricing_file pf WHERE pf."vendorId" = \${vendor.id} LIMIT 10
  \`
}`)
      expect(scanSource("lib/divisions/x.ts", pricing).map((x) => x.rule)).toContain(
        "unscoped-vendor-pricing-raw-sql",
      )
      expect(scanSource("lib/divisions/x.ts", file).map((x) => x.rule)).toContain(
        "unscoped-vendor-pricing-raw-sql",
      )
    })

    it("accepts vendor pricing raw SQL that interpolates the division predicate", () => {
      const src = fixture(`export async function f() {
  const { vendor, divisionIds } = await requireVendorDivisionScope()
  const visible = contractDivisionVisibleSql("c", vendor.id, divisionIds)
  return prisma.$queryRaw<Row[]>\`
    SELECT pf.id FROM pricing_file pf
    JOIN contract_pricing cp ON cp."vendorItemNo" = pf."vendorItemNo"
    JOIN contract c ON c.id = cp."contractId"
    WHERE pf."vendorId" = \${vendor.id} AND \${visible}
  \`
}`)
      expect(scanSource("lib/divisions/x.ts", src)).toEqual([])
    })
  })
})
