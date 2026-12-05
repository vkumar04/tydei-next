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
  pendingContract: ["pendingContractDivisionVisibleWhere"],
  vendorCogRecord: ["vendorCogScopedByDivisions"],
}

const DIVISION_ARG_HELPERS: Record<string, number> = {
  contractsOwnedByVendor: 2,
  contractOwnershipWhereVendor: 3,
  contractsPrimaryOwnedByVendor: 2,
  primaryContractOwnershipWhereVendor: 3,
  invoiceDivisionVisibleWhere: 2,
  contractDivisionVisibleSql: 3,
  optionalContractVisibleWhere: 2,
  optionalPrimaryContractVisibleWhere: 2,
  pendingContractDivisionVisibleWhere: 1,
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
  "optionalPrimaryContractVisibleWhere",
  "scopeContractWhereToFacility",
]

const WIDE_HELPERS = new Set([
  "contractsOwnedByVendor",
  "contractOwnershipWhereVendor",
  "vendorOwnershipWhere",
  "optionalContractVisibleWhere",
])

const TRANSPARENT_CALLS = new Set(OWNERSHIP_HELPERS)

const WIDE_SITE_ALLOWLIST: Record<string, string> = {
  "lib/actions/change-proposals.ts#getChangeProposal#contractChangeProposal.findFirst{include(contract)}:where.contract=contractsOwnedByVendor":
    "the vendor's own proposal; only the contract name is read",
  "lib/actions/change-proposals.ts#getVendorChangeProposals#contractChangeProposal.findMany{include(contract);orderBy}:where.contract=contractsOwnedByVendor":
    "the vendor's own proposals; only the contract name is read",
  "lib/actions/change-proposals.ts#withdrawChangeProposal#contractChangeProposal.updateMany{data}:where.contract=contractsOwnedByVendor":
    "withdraws the vendor's own proposal",
  "lib/actions/prospective-analysis.ts#getVendorLookbackComparison#contract.findMany{orderBy;select(annualValue,expirationDate,id,name,rebates,status,terms);take}:where.AND=vendorOwnershipWhere":
    "facility-side read of the facility's own contracts with this vendor",
  "lib/actions/prospective.ts#getVendorProposalDetail#facility.findMany{select(id,name)}:where.OR.contracts.some=vendorOwnershipWhere":
    "facility names for the vendor's own draft; names only",
  "lib/actions/search.ts#globalSearch#contract.findMany{orderBy;select(contractNumber,id,name,status,vendor);take}:where.AND=contractScope":
    "contract hits show name, number and status; description matching is primary-only",
  "lib/actions/search.ts#globalSearch#purchaseOrder.findMany{orderBy;select(id,poNumber,status,totalCost,vendor);take}:where.AND=childContractScope":
    "the vendor's own purchase orders, gated on contract visibility",
  "lib/actions/vendor-analytics.ts#getVendorMarketShare#contract.count{}:where.AND=owned":
    "active contract count only",
  "lib/actions/vendor-analytics.ts#getVendorPerformance#contract.count{}:where.AND=owned":
    "contract count only",
  "lib/actions/vendor-analytics.ts#getVendorPerformance#contract.groupBy{by(\"facilityId\")}:where.AND=owned":
    "distinct facility count only",
  "lib/actions/vendor-contracts.ts#getVendorContracts#contract.count{}:where=where":
    "filtered row total for the pager",
  "lib/actions/vendor-contracts.ts#getVendorContracts#contract.findMany{orderBy;select(contractNumber,contractType,createdAt,effectiveDate,expirationDate,facility,facilityId,id,name,productCategory,productCategoryId,status,totalValue,updatedAt,vendorDivisionId,vendorId);skip;take}:where=where":
    "list rows; non-primary rows drop money and free text",
  "lib/actions/vendor-dashboard.ts#computeVendorDashboardStats#contract.count{}:where.AND=owned":
    "active contract count",
  "lib/actions/vendor-dashboard.ts#computeVendorDashboardStats#contract.groupBy{by(\"facilityId\")}:where.AND=owned":
    "distinct facility count",
  "lib/actions/vendor-dashboard.ts#getVendorContractStatusBreakdown#contract.count{}:where.AND=owned":
    "status counts only",
  "lib/actions/vendor-dashboard.ts#getVendorRecentContracts#contract.findMany{orderBy;select(facility,id,name,status);take}:where=contractsOwnedByVendor":
    "name, status and facility list",
  "lib/actions/vendor-invoices.ts#submitVendorInvoice#contract.count{}:where.AND=contractsOwnedByVendor":
    "relationship count before a vendor writes its own invoice",
  "lib/actions/vendor-purchase-orders.ts#createVendorPurchaseOrder#contract.count{}:where.AND=contractsOwnedByVendor":
    "relationship count before a vendor writes its own PO",
  "lib/actions/vendor-purchase-orders.ts#createVendorPurchaseOrder#contract.findFirst{select(contractFacilities,facilityId)}:where=contractOwnershipWhereVendor":
    "facility ids for the vendor's own PO",
  "lib/actions/vendor-purchase-orders.ts#getVendorFacilities#contract.findMany{include(contractFacilities,facility);orderBy}:where.AND=contractsOwnedByVendor":
    "facility picker; maps to facility and contract names",
  "lib/actions/vendor-purchase-orders.ts#getVendorPurchaseOrders#purchaseOrder.count{}:where=where":
    "the vendor's own purchase order count",
  "lib/actions/vendor-purchase-orders.ts#getVendorPurchaseOrders#purchaseOrder.findMany{orderBy;select(_count,facility,facilityId,id,isOffContract,orderDate,poNumber,status,totalCost,updatedAt);skip;take}:where=where":
    "the vendor's own purchase orders",
  "lib/actions/vendor-purchase-orders.ts#getVendorPurchaseOrders#purchaseOrder.groupBy{_count(_all);by(\"status\")}:where=where":
    "status counts over the vendor's own purchase orders",
  "lib/actions/vendor-reports/contracts-list.ts#getVendorReportContracts#contract.findMany{include(facility,vendor);orderBy}:where=contractsOwnedByVendor":
    "report contract picker; maps to name, type, status and facility",
  "lib/ai/tools.ts#getMarketShareAnalysis#contract.count{}:where.AND=contractsOwnedByVendor":
    "relationship count before the primary-scoped spend read",
  "lib/vendor/contract-totals.ts#loadVendorContractTotals#contract.count{}:where=portfolioWhere":
    "portfolio contract count shared by the contracts hero and the dashboard (moved from getVendorContracts)",
  "lib/vendor/contract-totals.ts#loadVendorContractTotals#contract.findMany{select(effectiveDate,expirationDate,status)}:where=portfolioWhere":
    "status and lifecycle counts (moved from getVendorContracts)",
  "lib/vendor/contract-totals.ts#loadVendorContractTotals#facility.findMany{orderBy;select(id,name)}:where.contracts.some=portfolioWhere":
    "facilities served and facility filter options (moved from getVendorContracts)",
  "lib/cog/vendor-cog-recompute.ts#recomputeMatchStatusesForVendorCog#contract.findMany{select(additionalVendorIds,effectiveDate,expirationDate,id,pricingItems,status,vendorId)}:where=contractsOwnedByVendor":
    "matches the vendor's own COG lines against contract SKUs it sells under",
}

const RAW_AGGREGATE_ALLOWLIST: Record<string, string> = {
  "lib/divisions/visible-pricing-items.ts#findVisiblePricingFiles#aggregates=bool_or":
    "boolean visibility flag per SKU; returns pricing_file ids, never contract values",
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

export function scanSource(file: string, original: string): Violation[] {
  const src = resolveHelperAliases(file, original)
  const out: Violation[] = []
  const push = (index: number, rule: string, snippet: string) =>
    out.push({ file, line: lineOf(src, index), rule, snippet: rule.startsWith("wide-") ? snippet : snippet.slice(0, 160) })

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

  if (file !== INVOICE_PRICING_GATE_FILE && /invoice|discrepancyCount|summarizeInvoices/i.test(src)) {
    const pricingReadRe = new RegExp(
      `\\b(?:prisma|tx)\\.(invoice|invoiceLineItem)\\.(?:${READ_OPS})\\s*\\(`,
      "g",
    )
    let pr: RegExpExecArray | null
    while ((pr = pricingReadRe.exec(src))) {
      const region = enclosingFunctionRegion(src, pr.index)
      if (!vendorOnlyFile && !VENDOR_SIDE_MARKERS.some((re) => re.test(region))) continue
      const open = pr.index + pr[0].length - 1
      const args = src.slice(open + 1, matchClose(src, open))
      if (/\binclude\s*:/.test(args)) {
        push(pr.index, "vendor-invoice-include", src.slice(pr.index, pr.index + 160))
        continue
      }
      const pricingSelect =
        INVOICE_PRICING_FIELD_RE.test(args) || /\bselect\s*:\s*[A-Za-z_$]/.test(args)
      if (pricingSelect && !region.includes(INVOICE_PRICING_GATE)) {
        push(pr.index, "ungated-vendor-invoice-pricing", src.slice(pr.index, pr.index + 160))
      }
    }
    const callRe = new RegExp(INVOICE_PRICING_CALL_RE.source, "g")
    let pc: RegExpExecArray | null
    while ((pc = callRe.exec(src))) {
      const region = enclosingFunctionRegion(src, pc.index)
      if (!vendorOnlyFile && !VENDOR_SIDE_MARKERS.some((re) => re.test(region))) continue
      if (region.includes(INVOICE_PRICING_GATE)) continue
      push(pc.index, "ungated-vendor-invoice-pricing", src.slice(pc.index, pc.index + 160))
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
    for (const site of wideHelperSites(file, src)) {
      if (WIDE_SITE_ALLOWLIST[site.key]) continue
      push(site.index, "wide-helper-not-allowlisted", site.key)
    }
    for (const use of importedSqlTagUses(file, src)) {
      push(use.index, "imported-sql-tag", use.text)
    }
    for (const raw of rawSqlTemplates(file, src)) {
      const key = rawAggregateKey(file, raw)
      if (key && !RAW_AGGREGATE_ALLOWLIST[key]) {
        push(raw.index, "wide-raw-sql-aggregate", key)
      }
    }
    for (const call of unsafeRawCallsWithDynamicSql(file, src)) {
      push(call.index, "raw-unsafe-dynamic-sql", call.text)
    }
  }

  return out
}

const INVOICE_PRICING_GATE_FILE = "lib/invoices/vendor-rows.ts"
const INVOICE_PRICING_GATE = "gateVendorInvoicePricing("
const INVOICE_PRICING_FIELD_RE =
  /\b(?:contractPrice|variancePercent|varianceAmount|poExcessAmount|poExcessQuantity|pricingContractId|validationFlags|duplicateOfId|disputeResolutionNote|priceVariance)\s*:/
const INVOICE_PRICING_CALL_RE =
  /\b(?:invoiceRowValidation|invoiceValidationTotals|summarizeInvoices|computeInvoiceValidation|vendorInvoiceRow)\s*\(|\.discrepancyCount\b/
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
const UNSAFE_RAW_CALLS = new Set(["$queryRawUnsafe", "$executeRawUnsafe"])
const HELPER_MODULE = /(^|\/)contracts-vendor-auth$/
const PRISMA_MODULE = /(^|\/|@)prisma(\/|$)/
const ANY_ADDITIONAL_VENDORS_SQL = /\bANY\s*\(\s*[A-Za-z0-9_."]*"?additionalVendorIds"?\s*\)/i
const SQL_AGGREGATE = /\b(sum|avg|count|min|max|bool_or|bool_and|every|array_agg|string_agg|json_agg|jsonb_agg|json_object_agg|jsonb_object_agg)\s*\(/gi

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

function moduleExportName(name: ts.ModuleExportName): string {
  return name.text
}

interface ImportBindings {
  aliases: Map<string, string>
  namespaces: Set<string>
  sqlTags: Set<string>
}

function importBindings(sf: ts.SourceFile): ImportBindings {
  const aliases = new Map<string, string>()
  const namespaces = new Set<string>()
  const sqlTags = new Set<string>()
  for (const stmt of sf.statements) {
    if (!ts.isImportDeclaration(stmt) || !ts.isStringLiteral(stmt.moduleSpecifier)) continue
    const spec = stmt.moduleSpecifier.text
    const helperModule = HELPER_MODULE.test(spec)
    const prismaModule = PRISMA_MODULE.test(spec)
    const clause = stmt.importClause
    if (!clause) continue
    if (clause.name && /sql/i.test(spec)) sqlTags.add(clause.name.text)
    const bindings = clause.namedBindings
    if (!bindings) continue
    if (ts.isNamespaceImport(bindings)) {
      if (helperModule) namespaces.add(bindings.name.text)
      continue
    }
    for (const el of bindings.elements) {
      const imported = moduleExportName(el.propertyName ?? el.name)
      const local = el.name.text
      if (imported === "sql") sqlTags.add(local)
      if (imported === local) continue
      if (helperModule || (prismaModule && imported === "Prisma")) aliases.set(local, imported)
    }
  }
  return { aliases, namespaces, sqlTags }
}

function isBindingName(id: ts.Identifier): boolean {
  const parent = id.parent
  if (ts.isPropertyAccessExpression(parent) && parent.name === id) return true
  if (ts.isPropertyAssignment(parent) && parent.name === id) return true
  if (ts.isVariableDeclaration(parent) && parent.name === id) return true
  if (ts.isParameter(parent) && parent.name === id) return true
  if (ts.isBindingElement(parent) && (parent.name === id || parent.propertyName === id)) return true
  if (ts.isFunctionDeclaration(parent) && parent.name === id) return true
  if (ts.isMethodDeclaration(parent) && parent.name === id) return true
  if (ts.isImportSpecifier(parent) || ts.isImportClause(parent) || ts.isNamespaceImport(parent)) return true
  if (ts.isExportSpecifier(parent)) return true
  if (ts.isPropertySignature(parent) || ts.isTypeReferenceNode(parent)) return true
  return false
}

export function resolveHelperAliases(file: string, src: string): string {
  if (!/\bas\s+[A-Za-z_$]/.test(src)) return src
  const sf = parse(file, src)
  const { aliases, namespaces } = importBindings(sf)
  if (aliases.size === 0 && namespaces.size === 0) return src
  const edits: { start: number; end: number; text: string }[] = []
  const visit = (node: ts.Node) => {
    if (
      ts.isPropertyAccessExpression(node) &&
      ts.isIdentifier(node.expression) &&
      namespaces.has(node.expression.text)
    ) {
      edits.push({ start: node.getStart(sf), end: node.getEnd(), text: node.name.text })
      return
    }
    if (ts.isIdentifier(node) && aliases.has(node.text) && !isBindingName(node)) {
      const canonical = aliases.get(node.text) ?? node.text
      if (ts.isShorthandPropertyAssignment(node.parent)) {
        edits.push({ start: node.getStart(sf), end: node.getEnd(), text: `${node.text}: ${canonical}` })
      } else {
        edits.push({ start: node.getStart(sf), end: node.getEnd(), text: canonical })
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(sf)
  let out = src
  for (const e of edits.sort((a, b) => b.start - a.start)) {
    out = out.slice(0, e.start) + e.text + out.slice(e.end)
  }
  return out
}

export interface RawSqlTemplate {
  index: number
  text: string
  fn: string
}

export function rawSqlTemplates(file: string, src: string): RawSqlTemplate[] {
  const sf = parse(file, src)
  const { sqlTags } = importBindings(sf)
  const out: RawSqlTemplate[] = []
  const visit = (node: ts.Node, insideRaw: boolean) => {
    if (ts.isTaggedTemplateExpression(node)) {
      const name = calleeName(node.tag)
      const isRaw = name !== null && RAW_TAGS.has(name)
      const importedTag = ts.isIdentifier(node.tag) && sqlTags.has(node.tag.text)
      if ((isRaw || isPrismaSqlTag(node.tag) || importedTag) && !insideRaw) {
        out.push({
          index: node.getStart(sf),
          text: node.template.getText(sf),
          fn: enclosingFunctionName(node),
        })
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
          fn: enclosingFunctionName(node),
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

export function importedSqlTagUses(file: string, src: string): { index: number; text: string }[] {
  if (!/\bimport\b[^\n]*sql/i.test(src)) return []
  const sf = parse(file, src)
  const { sqlTags } = importBindings(sf)
  if (sqlTags.size === 0) return []
  const out: { index: number; text: string }[] = []
  const visit = (node: ts.Node) => {
    if (ts.isTaggedTemplateExpression(node) && ts.isIdentifier(node.tag) && sqlTags.has(node.tag.text)) {
      out.push({ index: node.getStart(sf), text: node.getText(sf) })
    }
    ts.forEachChild(node, visit)
  }
  visit(sf)
  return out
}

export function unsafeRawCallsWithDynamicSql(file: string, src: string): { index: number; text: string }[] {
  if (!/RawUnsafe/.test(src)) return []
  const sf = parse(file, src)
  const out: { index: number; text: string }[] = []
  const visit = (node: ts.Node) => {
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      UNSAFE_RAW_CALLS.has(node.expression.name.text)
    ) {
      const first = node.arguments[0]
      const literal =
        first !== undefined && (ts.isStringLiteral(first) || ts.isNoSubstitutionTemplateLiteral(first))
      if (!literal) out.push({ index: node.getStart(sf), text: node.getText(sf) })
    }
    ts.forEachChild(node, visit)
  }
  visit(sf)
  return out
}

export function rawAggregateKey(file: string, raw: RawSqlTemplate): string | null {
  if (!ANY_ADDITIONAL_VENDORS_SQL.test(raw.text)) return null
  const aggregates = new Set<string>()
  for (const m of raw.text.matchAll(SQL_AGGREGATE)) aggregates.add(m[1].toLowerCase())
  if (aggregates.size === 0) return null
  return `${file}#${raw.fn}#aggregates=${Array.from(aggregates).sort().join(",")}`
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

function enclosingFunctionNode(node: ts.Node): ts.Node | null {
  for (let cur: ts.Node | undefined = node.parent; cur; cur = cur.parent) {
    if (ts.isFunctionLike(cur)) return cur
  }
  return null
}

function unwrapExpression(expr: ts.Expression): ts.Expression {
  let cur = expr
  while (
    ts.isParenthesizedExpression(cur) ||
    ts.isAsExpression(cur) ||
    ts.isSatisfiesExpression(cur) ||
    ts.isNonNullExpression(cur)
  ) {
    cur = cur.expression
  }
  return cur
}

function prismaCallParts(call: ts.CallExpression): { model: string; op: string } | null {
  const callee = call.expression
  if (!ts.isPropertyAccessExpression(callee)) return null
  const owner = callee.expression
  if (!ts.isPropertyAccessExpression(owner)) return null
  if (!ts.isIdentifier(owner.expression)) return null
  if (!/^(prisma|tx|db|client)$/.test(owner.expression.text)) return null
  return { model: owner.name.text, op: callee.name.text }
}

const SHAPE_KEYS = new Set(["select", "include", "omit", "_sum", "_avg", "_min", "_max", "_count", "by", "distinct"])

function objectKeys(obj: ts.ObjectLiteralExpression): string[] {
  const keys: string[] = []
  for (const p of obj.properties) {
    if (ts.isSpreadAssignment(p)) keys.push(`...${p.expression.getText()}`)
    else if (p.name) {
      const n = propertyName(p.name as ts.PropertyName)
      if (n) keys.push(n)
    }
  }
  return keys.sort()
}

function callShape(
  call: ts.CallExpression,
  resolveObject: (expr: ts.Expression) => ts.ObjectLiteralExpression | null,
): string {
  const first = call.arguments[0]
  if (!first) return ""
  const obj = resolveObject(first)
  if (!obj) return ""
  const parts: string[] = []
  for (const p of obj.properties) {
    if (ts.isSpreadAssignment(p)) {
      parts.push(`...${p.expression.getText()}`)
      continue
    }
    const name = p.name ? propertyName(p.name as ts.PropertyName) : null
    if (!name || name === "where") continue
    if (SHAPE_KEYS.has(name) && ts.isPropertyAssignment(p)) {
      const value = unwrapExpression(p.initializer)
      const inner = resolveObject(value)
      if (inner) parts.push(`${name}(${objectKeys(inner).join(",")})`)
      else if (ts.isArrayLiteralExpression(value)) {
        parts.push(`${name}(${value.elements.map((e) => e.getText()).sort().join(",")})`)
      } else parts.push(`${name}(${value.getText()})`)
    } else parts.push(name)
  }
  return parts.sort().join(";")
}

export interface WideSite {
  key: string
  helper: string
  index: number
}

export function wideHelperSites(file: string, src: string): WideSite[] {
  if (!Array.from(WIDE_HELPERS).some((h) => src.includes(h))) return []
  const sf = parse(file, src)

  const constObjects = new Map<string, ts.ObjectLiteralExpression>()
  const decls: ts.VariableDeclaration[] = []
  const collect = (node: ts.Node) => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
      decls.push(node)
      const init = unwrapExpression(node.initializer)
      if (ts.isObjectLiteralExpression(init)) constObjects.set(node.name.text, init)
    }
    ts.forEachChild(node, collect)
  }
  collect(sf)

  const resolveObject = (expr: ts.Expression): ts.ObjectLiteralExpression | null => {
    const e = unwrapExpression(expr)
    if (ts.isObjectLiteralExpression(e)) return e
    if (ts.isIdentifier(e)) return constObjects.get(e.text) ?? null
    return null
  }

  const derived = new Map<ts.VariableDeclaration, string>()
  const derivedFor = (id: ts.Identifier): ts.VariableDeclaration | null => {
    for (const [decl, name] of derived) {
      if (name !== id.text) continue
      const scope = enclosingFunctionNode(decl)
      if (scope === null) return decl
      for (let cur: ts.Node | undefined = id.parent; cur; cur = cur.parent) {
        if (cur === scope) return decl
      }
    }
    return null
  }
  const isWideCall = (node: ts.Node): node is ts.CallExpression =>
    ts.isCallExpression(node) && ts.isIdentifier(node.expression) && WIDE_HELPERS.has(node.expression.text)
  const isDerivedRef = (node: ts.Node): node is ts.Identifier =>
    ts.isIdentifier(node) && !isBindingName(node) && derivedFor(node) !== null
  const containsWide = (node: ts.Node): boolean => {
    let found = false
    const visit = (n: ts.Node) => {
      if (found) return
      if (isWideCall(n) || isDerivedRef(n)) {
        found = true
        return
      }
      ts.forEachChild(n, visit)
    }
    visit(node)
    return found
  }
  const containsRead = (node: ts.Node): boolean => {
    let found = false
    const visit = (n: ts.Node) => {
      if (found) return
      if (ts.isAwaitExpression(n) || (ts.isCallExpression(n) && prismaCallParts(n) !== null)) {
        found = true
        return
      }
      ts.forEachChild(n, visit)
    }
    visit(node)
    return found
  }

  let changed = true
  while (changed) {
    changed = false
    for (const d of decls) {
      if (derived.has(d) || !d.initializer) continue
      if (containsRead(d.initializer)) continue
      if (containsWide(d.initializer)) {
        derived.set(d, (d.name as ts.Identifier).text)
        changed = true
      }
    }
  }

  const insideDerivedInitializer = (node: ts.Node): boolean => {
    for (let cur: ts.Node | undefined = node.parent; cur; cur = cur.parent) {
      if (ts.isVariableDeclaration(cur) && derived.has(cur)) return true
      if (ts.isFunctionLike(cur)) return false
    }
    return false
  }

  const contextOf = (site: ts.Node): string => {
    const path: string[] = []
    let child: ts.Node = site
    for (let cur: ts.Node | undefined = site.parent; cur; child = cur, cur = cur.parent) {
      if (ts.isPropertyAssignment(cur) && cur.initializer === child) {
        const n = propertyName(cur.name)
        if (n) path.unshift(n)
      } else if (ts.isShorthandPropertyAssignment(cur)) {
        path.unshift(cur.name.text)
      } else if (ts.isCallExpression(cur) && cur.arguments.some((a) => a === child)) {
        const parts = prismaCallParts(cur)
        if (parts) return `${parts.model}.${parts.op}{${callShape(cur, resolveObject)}}:${path.join(".")}`
        const callee = cur.expression.getText(sf)
        if (TRANSPARENT_CALLS.has(callee)) continue
        return `call:${callee}:${path.join(".")}`
      } else if (ts.isReturnStatement(cur) || (ts.isArrowFunction(cur) && cur.body === child)) {
        return `return:${path.join(".")}`
      } else if (ts.isFunctionLike(cur) || ts.isSourceFile(cur)) {
        break
      }
    }
    return `expr:${path.join(".")}`
  }

  const out: WideSite[] = []
  const visit = (node: ts.Node) => {
    if (isWideCall(node) && !insideDerivedInitializer(node)) {
      const helper = (node.expression as ts.Identifier).text
      out.push({
        key: `${file}#${enclosingFunctionName(node)}#${contextOf(node)}=${helper}`,
        helper,
        index: node.getStart(sf),
      })
    } else if (isDerivedRef(node) && !insideDerivedInitializer(node)) {
      const parent = node.parent
      const methodReceiver = ts.isPropertyAccessExpression(parent) && parent.expression === node
      if (!methodReceiver) {
        out.push({
          key: `${file}#${enclosingFunctionName(node)}#${contextOf(node)}=${node.text}`,
          helper: node.text,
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
  }, 30_000)

  it("every wide-helper allowlist entry still matches a call site", () => {
    const used = new Set(
      files.flatMap((full) => {
        const rel = relative(ROOT, full)
        const src = resolveHelperAliases(rel, readFileSync(full, "utf8"))
        return wideHelperSites(rel, src).map((c) => c.key)
      }),
    )
    expect(Object.keys(WIDE_SITE_ALLOWLIST).filter((k) => !used.has(k))).toEqual([])
  })

  it("every raw-aggregate allowlist entry still matches a query", () => {
    const used = new Set(
      files.flatMap((full) => {
        const rel = relative(ROOT, full)
        const src = resolveHelperAliases(rel, readFileSync(full, "utf8"))
        return rawSqlTemplates(rel, src)
          .map((raw) => rawAggregateKey(rel, raw))
          .filter((k): k is string => k !== null)
      }),
    )
    expect(Object.keys(RAW_AGGREGATE_ALLOWLIST).filter((k) => !used.has(k))).toEqual([])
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

    it("flags a pending read scoped by a hand-rolled division filter instead of the helper", () => {
      const v = scanSource(
        "lib/actions/x.ts",
        fixture(`export async function f() {
  const { vendor, divisionIds } = await requireVendorDivisionScope()
  await prisma.pendingContract.findMany({
    where: { vendorId: vendor.id, vendorDivisionId: { in: divisionIds ?? [] } },
  })
}`),
      )
      expect(v.map((x) => x.rule)).toContain("unscoped-vendor-pendingContract-read")
    })

    it("flags pendingContractDivisionVisibleWhere called with a literal undefined", () => {
      const v = scanSource(
        "lib/actions/x.ts",
        fixture(`export async function f() {
  const { vendor } = await requireVendorDivisionScope()
  await prisma.pendingContract.findMany({
    where: { AND: [{ vendorId: vendor.id }, pendingContractDivisionVisibleWhere(undefined)] },
  })
}`),
      )
      expect(v.map((x) => x.rule)).toContain("division-arg")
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

    it("flags a vendor invoice read that returns pricing fields without the pricing gate", () => {
      const v = scanSource(
        "lib/actions/vendor-x.ts",
        fixture(`export async function f() {
  const { vendor, divisionIds } = await requireVendorDivisionScope()
  return prisma.invoice.findMany({
    where: { AND: [{ vendorId: vendor.id }, invoiceDivisionVisibleWhere(vendor.id, divisionIds)] },
    select: { id: true, lineItems: { select: { contractPrice: true, varianceAmount: true } } },
  })
}`),
      )
      expect(v.map((x) => x.rule)).toContain("ungated-vendor-invoice-pricing")
    })

    it("flags a vendor invoice read through a select constant, an include, or a validation total without the gate", () => {
      const v = scanSource(
        "lib/actions/invoices.ts",
        fixture(`export async function a() {
  const { vendor, divisionIds } = await requireVendorDivisionScope()
  return prisma.invoice.findMany({
    where: { AND: [{ vendorId: vendor.id }, invoiceDivisionVisibleWhere(vendor.id, divisionIds)] },
    select: LIST_SELECT,
  })
}
export async function b() {
  const { vendor, divisionIds } = await requireVendorDivisionScope()
  return prisma.invoice.findMany({
    where: { AND: [{ vendorId: vendor.id }, invoiceDivisionVisibleWhere(vendor.id, divisionIds)] },
    include: { lineItems: true },
  })
}
export async function c() {
  const { vendor } = await requireVendorDivisionScope()
  const result = await persistInvoiceValidation("i", "f")
  return { vendorId: vendor.id, findingCount: result.discrepancyCount }
}`),
      )
      expect(v.map((x) => x.rule).sort()).toEqual([
        "ungated-vendor-invoice-pricing",
        "ungated-vendor-invoice-pricing",
        "vendor-invoice-include",
      ])
    })

    it("accepts a vendor invoice read that passes its rows through the pricing gate", () => {
      const v = scanSource(
        "lib/actions/vendor-x.ts",
        fixture(`export async function f() {
  const { vendor, divisionIds } = await requireVendorDivisionScope()
  const invoices = await prisma.invoice.findMany({
    where: { AND: [{ vendorId: vendor.id }, invoiceDivisionVisibleWhere(vendor.id, divisionIds)] },
    select: VENDOR_INVOICE_SELECT,
  })
  return gateVendorInvoicePricing(invoices, vendor.id, divisionIds)
}`),
      )
      expect(v).toEqual([])
    })

    it("leaves facility-side invoice reads with pricing fields alone", () => {
      const v = scanSource(
        "lib/actions/invoices.ts",
        fixture(`export async function f() {
  const { facility } = await requireFacility()
  return prisma.invoice.findMany({ where: { facilityId: facility.id }, include: { lineItems: true } })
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
        "lib/actions/vendor-x.ts#getVendorRebateTotals#rebate.findMany{}:where.contract=contractsOwnedByVendor",
        "lib/actions/vendor-x.ts#getVendorContractValue#contract.findFirst{}:where=contractOwnershipWhereVendor",
      ])
    })

    const RECENT_CONTRACTS = `export async function getVendorRecentContracts() {
  const { vendor, divisionIds } = await requireVendorDivisionScope()
  return prisma.contract.findMany({
    where: contractsOwnedByVendor(vendor.id, divisionIds),
    select: { id: true, name: true, status: true, facility: { select: { name: true } } },
    orderBy: { updatedAt: "desc" },
    take: 5,
  })
}`

    it("accepts the primary helpers anywhere and the wide helper at an allowlisted call site", () => {
      const primary = scanSource(
        "lib/actions/vendor-x.ts",
        fixture(`export async function getVendorRebateTotals() {
  const { vendor, divisionIds } = await requireVendorDivisionScope()
  await prisma.contract.findFirst({ where: primaryContractOwnershipWhereVendor("c", vendor.id, divisionIds) })
  return prisma.rebate.findMany({ where: { contract: contractsPrimaryOwnedByVendor(vendor.id, divisionIds) } })
}`),
      )
      const allowed = scanSource("lib/actions/vendor-dashboard.ts", fixture(RECENT_CONTRACTS))
      expect(primary).toEqual([])
      expect(allowed).toEqual([])
    })

    it("flags a new money read added inside an allowlisted function", () => {
      const aggregate = scanSource(
        "lib/actions/vendor-dashboard.ts",
        fixture(
          RECENT_CONTRACTS.replace(
            "  return prisma.contract.findMany({",
            `  await prisma.rebate.aggregate({
    where: { contract: contractsOwnedByVendor(vendor.id, divisionIds) },
    _sum: { rebateEarned: true },
  })
  return prisma.contract.findMany({`,
          ),
        ),
      )
      const widenedSelect = scanSource(
        "lib/actions/vendor-dashboard.ts",
        fixture(RECENT_CONTRACTS.replace("status: true,", "status: true, totalValue: true,")),
      )
      const viaVariable = scanSource(
        "lib/vendor/contract-totals.ts",
        fixture(`export async function loadVendorContractTotals(vendorId: string, divisionIds: string[] | undefined) {
  const portfolioWhere = contractsOwnedByVendor(vendorId, divisionIds)
  const count = await prisma.contract.count({ where: portfolioWhere })
  const money = await prisma.contract.findMany({
    where: portfolioWhere,
    select: { status: true, effectiveDate: true, expirationDate: true, annualValue: true },
  })
  return { count, money }
}`),
      )
      const flagged = (v: Violation[]) =>
        v.filter((x) => x.rule === "wide-helper-not-allowlisted").map((x) => x.snippet)
      expect(flagged(aggregate)).toEqual([
        "lib/actions/vendor-dashboard.ts#getVendorRecentContracts#rebate.aggregate{_sum(rebateEarned)}:where.contract=contractsOwnedByVendor",
      ])
      expect(flagged(widenedSelect)).toEqual([
        "lib/actions/vendor-dashboard.ts#getVendorRecentContracts#contract.findMany{orderBy;select(facility,id,name,status,totalValue);take}:where=contractsOwnedByVendor",
      ])
      expect(flagged(viaVariable)).toEqual([
        "lib/vendor/contract-totals.ts#loadVendorContractTotals#contract.findMany{select(annualValue,effectiveDate,expirationDate,status)}:where=portfolioWhere",
      ])
    })

    it("follows a wide scope through derived variables and helper arguments", () => {
      const v = scanSource(
        "lib/actions/vendor-x.ts",
        fixture(`export async function getVendorAlertsX() {
  const { vendor, divisionIds } = await requireVendorDivisionScope()
  const visible = contractsOwnedByVendor(vendor.id, divisionIds)
  const conditions = [visible, { status: "active" }]
  const where = { AND: conditions }
  conditions.push({ name: "x" })
  return aggregateTotals(where)
}`),
      )
      expect(v.map((x) => x.snippet)).toEqual([
        "lib/actions/vendor-x.ts#getVendorAlertsX#call:aggregateTotals:=where",
      ])
    })

    it("treats vendorOwnershipWhere and optionalContractVisibleWhere as wide helpers", () => {
      const v = scanSource(
        "lib/actions/vendor-x.ts",
        fixture(`export async function getVendorRebateLedger() {
  const { vendor, divisionIds } = await requireVendorDivisionScope()
  await prisma.rebate.aggregate({ where: { contract: vendorOwnershipWhere(vendor.id) }, _sum: { rebateEarned: true } })
  return prisma.alert.findMany({
    where: { AND: [{ vendorId: vendor.id }, optionalContractVisibleWhere(vendor.id, divisionIds)] },
    select: { title: true, description: true },
  })
}`),
      )
      expect(v.filter((x) => x.rule === "wide-helper-not-allowlisted").map((x) => x.snippet)).toEqual([
        "lib/actions/vendor-x.ts#getVendorRebateLedger#rebate.aggregate{_sum(rebateEarned)}:where.contract=vendorOwnershipWhere",
        "lib/actions/vendor-x.ts#getVendorRebateLedger#alert.findMany{select(description,title)}:where.AND=optionalContractVisibleWhere",
      ])
    })

    it("resolves aliased and namespace imports of the helpers", () => {
      const v = scanSource(
        "lib/actions/vendor-x.ts",
        `"use server"
import { contractsOwnedByVendor as owned } from "@/lib/actions/contracts-vendor-auth"
import * as auth from "@/lib/actions/contracts-vendor-auth"
export async function getVendorRebateTotals() {
  const { vendor, divisionIds } = await requireVendorDivisionScope()
  await prisma.rebate.findMany({ where: { contract: owned(vendor.id, divisionIds) } })
  await prisma.contract.findMany({ where: owned(vendor.id) })
  return prisma.contract.findFirst({ where: auth.contractOwnershipWhereVendor("c", vendor.id, divisionIds) })
}`,
      )
      expect(v.map((x) => `${x.rule} ${x.rule === "division-arg" ? "" : x.snippet}`.trim())).toEqual([
        "division-arg",
        "wide-helper-not-allowlisted lib/actions/vendor-x.ts#getVendorRebateTotals#rebate.findMany{}:where.contract=contractsOwnedByVendor",
        "wide-helper-not-allowlisted lib/actions/vendor-x.ts#getVendorRebateTotals#contract.findMany{}:where=contractsOwnedByVendor",
        "wide-helper-not-allowlisted lib/actions/vendor-x.ts#getVendorRebateTotals#contract.findFirst{}:where=contractOwnershipWhereVendor",
      ])
    })

    it("accepts an aliased primary helper as the scope of a vendor contract read", () => {
      const v = scanSource(
        "lib/actions/vendor-x.ts",
        `"use server"
import { contractsPrimaryOwnedByVendor as mine } from "@/lib/actions/contracts-vendor-auth"
export async function f() {
  const { vendor, divisionIds } = await requireVendorDivisionScope()
  return prisma.contract.findMany({ where: mine(vendor.id, divisionIds) })
}`,
      )
      expect(v).toEqual([])
    })

    it("reads raw SQL built with an aliased Prisma namespace", () => {
      const v = scanSource(
        "lib/actions/analytics/x.ts",
        `import { Prisma as P } from "@/lib/generated/prisma/client"
export async function f() {
  const { vendor } = await requireVendor()
  const q = P.sql\`SELECT 1 FROM contract ctr WHERE ctr."vendorId" = \${vendor.id}\`
  return prisma.$queryRaw(q)
}`,
      )
      expect(v.map((x) => x.rule)).toContain("unscoped-vendor-contract-raw-sql")
    })

    it("flags raw SQL that aggregates over contracts matched through ANY(additionalVendorIds)", () => {
      const v = scanSource(
        "lib/actions/analytics/x.ts",
        fixture(`export async function getVendorGroupedRebates() {
  const { vendor, divisionIds } = await requireVendorDivisionScope()
  const visible = contractDivisionVisibleSql("c", vendor.id, divisionIds)
  return prisma.$queryRaw<Row[]>\`
    SELECT SUM(r."rebateEarned") AS earned
    FROM rebate r JOIN contract c ON c.id = r."contractId"
    WHERE (c."vendorId" = \${vendor.id} OR \${vendor.id} = ANY(c."additionalVendorIds")) AND \${visible}
  \`
}`),
      )
      expect(v.map((x) => `${x.rule} ${x.snippet}`)).toEqual([
        "wide-raw-sql-aggregate lib/actions/analytics/x.ts#getVendorGroupedRebates#aggregates=sum",
      ])
    })

    it("re-flags the allowlisted pricing visibility query when a money aggregate is added", () => {
      const query = (agg: string) => `import { Prisma } from "@/lib/generated/prisma/client"
export async function findVisiblePricingFiles(vendorId: string, divisionIds: string[]) {
  const visible = contractDivisionVisibleSql("c", vendorId, divisionIds)
  return prisma.$queryRaw<{ id: string }[]>\`
    WITH priced AS (
      SELECT cp."vendorItemNo" AS sku_key, bool_or(\${visible}) AS visible${agg}
      FROM contract_pricing cp JOIN contract c ON c.id = cp."contractId"
      WHERE c."vendorId" = \${vendorId} OR \${vendorId} = ANY(c."additionalVendorIds")
      GROUP BY 1
    )
    SELECT pf.id FROM pricing_file pf LEFT JOIN priced p ON p.sku_key = pf."vendorItemNo"
  \`
}`
      const file = "lib/divisions/visible-pricing-items.ts"
      expect(scanSource(file, query("")).filter((x) => x.rule === "wide-raw-sql-aggregate")).toEqual([])
      expect(
        scanSource(file, query(`, max(cp."unitPrice") AS price`))
          .filter((x) => x.rule === "wide-raw-sql-aggregate")
          .map((x) => x.snippet),
      ).toEqual([`${file}#findVisiblePricingFiles#aggregates=bool_or,max`])
    })

    it("flags $queryRawUnsafe and $executeRawUnsafe called with a non-literal SQL string", () => {
      const v = scanSource(
        "lib/actions/x.ts",
        fixture(`export async function f(table: string) {
  const query = "SELECT * FROM " + table
  await prisma.$queryRawUnsafe(query)
  await tx.$executeRawUnsafe(\`DELETE FROM \${table}\`)
  return prisma.$queryRawUnsafe("SELECT 1 WHERE $1 = 1", table)
}`),
      )
      expect(v.filter((x) => x.rule === "raw-unsafe-dynamic-sql")).toHaveLength(2)
    })

    it("flags a bare imported sql tag and still reads the SQL inside it", () => {
      const named = scanSource(
        "lib/actions/analytics/x.ts",
        `import { sql } from "@prisma/client/sql"
export async function f() {
  const { vendor } = await requireVendor()
  return prisma.$queryRaw(sql\`SELECT 1 FROM contract c WHERE c."vendorId" = \${vendor.id}\`)
}`,
      )
      const aliasedDefault = scanSource(
        "lib/actions/analytics/x.ts",
        `import q from "sql-template-tag"
export async function f() {
  const { vendor } = await requireVendor()
  const stmt = q\`SELECT 1 FROM contract c WHERE \${vendor.id} = ANY(c."additionalVendorIds")\`
  return prisma.$queryRaw(stmt)
}`,
      )
      expect(named.map((x) => x.rule)).toEqual(
        expect.arrayContaining(["imported-sql-tag", "unscoped-vendor-contract-raw-sql"]),
      )
      expect(aliasedDefault.map((x) => x.rule)).toEqual(
        expect.arrayContaining(["imported-sql-tag", "unscoped-vendor-contract-raw-sql"]),
      )
    })

    it("names an AI tool's execute block after the tool for the allowlist", () => {
      const sites = wideHelperSites(
        "lib/ai/tools.ts",
        `export function buildVendorChatTools(ctx: Ctx) {
  return {
    getRebateLedger: tool({
      execute: async () => prisma.rebate.findMany({ where: { contract: contractsOwnedByVendor(ctx.vendorId, ctx.divisionIds) } }),
    }),
  }
}`,
      )
      expect(sites.map((c) => c.key)).toEqual([
        "lib/ai/tools.ts#getRebateLedger#rebate.findMany{}:where.contract=contractsOwnedByVendor",
      ])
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
