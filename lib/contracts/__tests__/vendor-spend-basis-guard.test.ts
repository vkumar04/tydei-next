import { beforeEach, describe, expect, expectTypeOf, it, vi } from "vitest"
import { readFileSync, readdirSync, statSync } from "node:fs"
import path from "node:path"
import ts from "@typescript/typescript6"

const { cogCalls } = vi.hoisted(() => ({ cogCalls: [] as unknown[] }))

vi.mock("@/lib/db", () => {
  const record = (where: unknown) => {
    cogCalls.push(where)
  }
  return {
    prisma: {
      cOGRecord: {
        findMany: vi.fn(async ({ where }: { where: unknown }) => {
          record(where)
          return []
        }),
        aggregate: vi.fn(async ({ where }: { where: unknown }) => {
          record(where)
          return {
            _sum: { extendedPrice: 0, quantity: 0 },
            _max: { transactionDate: null },
          }
        }),
        groupBy: vi.fn(async ({ where }: { where: unknown }) => {
          record(where)
          return [{ category: "Spine" }]
        }),
      },
      rebate: { findMany: vi.fn(async () => []) },
      contractPricing: { findMany: vi.fn(async () => []) },
      contract: { findMany: vi.fn(async () => []) },
    },
  }
})

vi.mock("@/lib/categories/resolve", () => ({
  loadConfirmedCategoryMap: vi.fn(async () => new Map<string, string>()),
  applyConfirmedCategoryMapToNames: (names: string[]) => names,
}))

import {
  effectiveSpendBasis,
  spendBasisWhere,
} from "@/lib/contracts/accrual-spend-filter"
import { buildAccrualTimelineForContract } from "@/lib/contracts/accrual-timeline/build-timeline"
import {
  loadContractOpenPeriodProjection,
  loadTermOpenWindowSpend,
} from "@/lib/contracts/open-period-projection"
import type { AccrualContract } from "@/lib/contracts/accrual-timeline/types"
import type { loadContractsCurrentSpend } from "@/lib/contracts/contract-current-spend"
import type {
  loadContractsAccrualDailySpend,
  loadContractsAccrualSpend,
} from "@/lib/contracts/contract-accrual-spend"

const AS_OF = new Date("2025-05-15T12:00:00Z")

const contract = {
  id: "c-1",
  name: "Guarded",
  contractType: "usage",
  facilityId: "fac-1",
  vendorId: "v-1",
  additionalVendorIds: ["v-2"],
  status: "active",
  effectiveDate: new Date("2024-01-01T00:00:00Z"),
  expirationDate: new Date("2028-12-31T00:00:00Z"),
  productCategory: { name: "Spine" },
  contractFacilities: [],
  terms: [
    {
      id: "t-spend",
      termType: "spend_rebate",
      termName: "Spend",
      appliesTo: "all_products",
      categories: [],
      evaluationPeriod: "quarterly",
      rebateMethod: "cumulative",
      effectiveStart: null,
      effectiveEnd: null,
      growthOnly: false,
      spendBaseline: null,
      tiers: [
        {
          id: "tier-1",
          termId: "t-spend",
          tierNumber: 1,
          tierName: null,
          spendMin: 0,
          spendMax: null,
          volumeMin: null,
          volumeMax: null,
          marketShareMin: null,
          marketShareMax: null,
          rebateType: "percent_of_spend",
          rebateValue: 0.02,
        },
      ],
    },
  ],
} as unknown as AccrualContract

function hasVendorSet(where: unknown): boolean {
  const text = JSON.stringify(where)
  return text.includes('"vendorId"') || text.includes('{"contractId":null}')
}

function spendReads(): Array<Record<string, unknown>> {
  return (cogCalls as Array<Record<string, unknown> | undefined>).filter(
    (w): w is Record<string, unknown> => w !== undefined && "transactionDate" in w,
  )
}

function expectContractTaggedOnly() {
  const reads = spendReads()
  expect(reads.length).toBeGreaterThan(0)
  for (const where of reads) {
    expect(where.contractId).toBe("c-1")
    expect(where.matchStatus).toEqual({ in: ["on_contract", "price_variance"] })
    expect(hasVendorSet(where)).toBe(false)
  }
}

beforeEach(() => {
  cogCalls.length = 0
})

describe("vendor spend basis: runtime guard", () => {
  it("forces the contract-tagged basis when there is no caller facility", () => {
    expect(effectiveSpendBasis("accrual", null)).toBe("contract")
    expect(effectiveSpendBasis("contract", null)).toBe("contract")
    expect(effectiveSpendBasis("accrual", "fac-1")).toBe("accrual")
    expect(effectiveSpendBasis("contract", "fac-1")).toBe("contract")
  })

  it("names both bases by their where clause", () => {
    expect(spendBasisWhere("contract", { id: "c-1", vendorIds: ["v-1"] })).toEqual({
      contractId: "c-1",
      matchStatus: { in: ["on_contract", "price_variance"] },
    })
    expect(spendBasisWhere("accrual", { id: "c-1", vendorIds: ["v-1"] })).toEqual({
      vendorId: { in: ["v-1"] },
      OR: [{ contractId: null }, { contractId: "c-1" }],
    })
  })

  it("the timeline reads contract-tagged spend for a null facility even when asked for accrual", async () => {
    await buildAccrualTimelineForContract(contract, null, { asOf: AS_OF, spendBasis: "accrual" })
    expectContractTaggedOnly()
  })

  it("the open-period projection reads contract-tagged spend for a null facility even when asked for accrual", async () => {
    await loadContractOpenPeriodProjection(contract, null, AS_OF, "accrual")
    expectContractTaggedOnly()
  })

  it("the open-window loader reads contract-tagged spend for a null facility even when asked for accrual", async () => {
    await loadTermOpenWindowSpend({
      contract,
      term: contract.terms[0]!,
      facilityIds: ["fac-1"],
      cogCategoryUniverse: [],
      carveOutExclusion: null,
      asOf: AS_OF,
      callerFacilityId: null,
      spendBasis: "accrual",
    })
    expectContractTaggedOnly()
  })

  it("a facility caller does get the vendor-set accrual basis, so the checks above can fail", async () => {
    await loadTermOpenWindowSpend({
      contract,
      term: contract.terms[0]!,
      facilityIds: ["fac-1"],
      cogCategoryUniverse: [],
      carveOutExclusion: null,
      asOf: AS_OF,
      callerFacilityId: "fac-1",
      spendBasis: "accrual",
    })
    const reads = spendReads()
    expect(reads.length).toBeGreaterThan(0)
    expect(reads.every(hasVendorSet)).toBe(true)
  })

  it("the facility-only spend loaders require a facility id", () => {
    expectTypeOf<Parameters<typeof loadContractsCurrentSpend>[1]>().toEqualTypeOf<string>()
    expectTypeOf<Parameters<typeof loadContractsAccrualSpend>[1]>().toEqualTypeOf<string>()
    expectTypeOf<Parameters<typeof loadContractsAccrualDailySpend>[1]>().toEqualTypeOf<string>()
  })
})

const REPO_ROOT = path.resolve(__dirname, "../../..")
const VENDOR_GATES = new Set(["requireVendor", "requireVendorDivisionScope", "requireContractScope"])
const FACILITY_GATES = new Set(["requireFacility", "requireAdmin"])
const VENDOR_LIB_FILES = [
  "lib/alerts/vendor-synthesize-persist.ts",
  "lib/ai/vendor-contract-performance.ts",
  "lib/contracts/renewal-risk.ts",
  "lib/contracts/rebate-forecast-data.ts",
]
const FACILITY_ONLY_SPEND = new Set([
  "loadContractsCurrentSpend",
  "loadContractsAccrualSpend",
  "loadContractsAccrualDailySpend",
  "accrualSpendWhere",
])
const BASIS_LOADERS: Record<string, "positional" | "object"> = {
  buildAccrualTimelineForContract: "positional",
  loadContractOpenPeriodProjection: "positional",
  loadTermOpenWindowSpend: "object",
}

interface FnInfo {
  name: string
  node: ts.Node
  params: Map<string, string>
  vendorGate: boolean
  facilityGate: boolean
  calls: Set<string>
}

function calleeName(call: ts.CallExpression): string | null {
  const e = call.expression
  if (ts.isIdentifier(e)) return e.text
  if (ts.isPropertyAccessExpression(e)) return e.name.text
  return null
}

function collectFunctions(sf: ts.SourceFile): FnInfo[] {
  const out: FnInfo[] = []
  const add = (name: string, fn: ts.FunctionLikeDeclaration) => {
    const params = new Map<string, string>()
    for (const p of fn.parameters) {
      if (ts.isIdentifier(p.name)) params.set(p.name.text, p.type ? p.type.getText(sf) : "")
      if (ts.isObjectBindingPattern(p.name)) {
        for (const el of p.name.elements) {
          if (ts.isIdentifier(el.name)) params.set(el.name.text, "destructured")
        }
      }
    }
    const info: FnInfo = {
      name,
      node: fn,
      params,
      vendorGate: false,
      facilityGate: false,
      calls: new Set(),
    }
    const walk = (n: ts.Node) => {
      if (ts.isCallExpression(n)) {
        const callee = calleeName(n)
        if (callee) {
          info.calls.add(callee)
          if (VENDOR_GATES.has(callee)) info.vendorGate = true
          if (FACILITY_GATES.has(callee)) info.facilityGate = true
        }
      }
      ts.forEachChild(n, walk)
    }
    if (fn.body) walk(fn.body)
    out.push(info)
  }
  for (const stmt of sf.statements) {
    if (ts.isFunctionDeclaration(stmt) && stmt.name) add(stmt.name.text, stmt)
    if (ts.isVariableStatement(stmt)) {
      for (const d of stmt.declarationList.declarations) {
        if (
          ts.isIdentifier(d.name) &&
          d.initializer &&
          (ts.isArrowFunction(d.initializer) || ts.isFunctionExpression(d.initializer))
        ) {
          add(d.name.text, d.initializer)
        }
      }
    }
  }
  return out
}

function vendorReachable(fns: FnInfo[], wholeFile: boolean): FnInfo[] {
  const byName = new Map(fns.map((f) => [f.name, f]))
  const reached = new Set<string>()
  const queue = fns.filter((f) => wholeFile || f.vendorGate).map((f) => f.name)
  while (queue.length > 0) {
    const name = queue.pop()!
    if (reached.has(name)) continue
    reached.add(name)
    for (const callee of byName.get(name)?.calls ?? []) {
      if (byName.has(callee) && !reached.has(callee)) queue.push(callee)
    }
  }
  return fns.filter((f) => reached.has(f.name))
}

function localNullOnVendorBranch(fn: FnInfo, name: string): boolean {
  let ok = false
  const walk = (n: ts.Node) => {
    if (
      ts.isVariableDeclaration(n) &&
      ts.isIdentifier(n.name) &&
      n.name.text === name &&
      n.initializer &&
      ts.isConditionalExpression(n.initializer) &&
      n.initializer.whenFalse.kind === ts.SyntaxKind.NullKeyword
    ) {
      ok = true
    }
    ts.forEachChild(n, walk)
  }
  walk(fn.node)
  return ok
}

function facilityArgIsSafe(arg: ts.Expression | undefined, fn: FnInfo): boolean {
  if (!arg) return false
  if (arg.kind === ts.SyntaxKind.NullKeyword) return true
  if (ts.isConditionalExpression(arg)) return arg.whenFalse.kind === ts.SyntaxKind.NullKeyword
  if (ts.isIdentifier(arg)) {
    const type = fn.params.get(arg.text)
    if (type !== undefined && (/\bnull\b/.test(type) || type === "destructured")) return true
    return localNullOnVendorBranch(fn, arg.text)
  }
  return false
}

function facilityArgOf(call: ts.CallExpression, kind: "positional" | "object"): ts.Expression | undefined {
  if (kind === "positional") return call.arguments[1]
  const obj = call.arguments[0]
  if (!obj || !ts.isObjectLiteralExpression(obj)) return undefined
  for (const prop of obj.properties) {
    if (ts.isPropertyAssignment(prop) && prop.name.getText() === "callerFacilityId") return prop.initializer
    if (ts.isShorthandPropertyAssignment(prop) && prop.name.text === "callerFacilityId") return prop.name
  }
  return undefined
}

function asksForAccrual(call: ts.CallExpression): boolean {
  let found = false
  const walk = (n: ts.Node) => {
    if (ts.isStringLiteral(n) && n.text === "accrual") found = true
    ts.forEachChild(n, walk)
  }
  for (const a of call.arguments) walk(a)
  return found
}

function scanSource(file: string, text: string, wholeFile: boolean): string[] {
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
  const fns = collectFunctions(sf)
  const reachable = vendorReachable(fns, wholeFile)
  if (reachable.length === 0) return []
  const violations: string[] = []
  const vendorOnly = wholeFile || !fns.some((f) => f.facilityGate)
  if (vendorOnly) {
    for (const stmt of sf.statements) {
      if (!ts.isImportDeclaration(stmt) || !stmt.importClause?.namedBindings) continue
      const bindings = stmt.importClause.namedBindings
      if (!ts.isNamedImports(bindings)) continue
      for (const el of bindings.elements) {
        if (FACILITY_ONLY_SPEND.has(el.name.text)) {
          violations.push(`${file}: imports ${el.name.text}`)
        }
      }
    }
  }
  for (const fn of reachable) {
    const walk = (n: ts.Node) => {
      if (ts.isIdentifier(n) && FACILITY_ONLY_SPEND.has(n.text)) {
        violations.push(`${file}:${fn.name} uses ${n.text}`)
      }
      if (ts.isCallExpression(n)) {
        const callee = calleeName(n)
        const kind = callee && Object.hasOwn(BASIS_LOADERS, callee) ? BASIS_LOADERS[callee] : undefined
        if (callee && kind) {
          const arg = facilityArgOf(n, kind)
          const isNullLiteral = arg?.kind === ts.SyntaxKind.NullKeyword
          if (asksForAccrual(n) && !isNullLiteral) {
            violations.push(`${file}:${fn.name} asks ${callee} for accrual with a facility`)
          } else if (!facilityArgIsSafe(arg, fn)) {
            violations.push(`${file}:${fn.name} passes ${callee} a facility that is not null for a vendor`)
          }
        }
      }
      ts.forEachChild(n, walk)
    }
    walk(fn.node)
  }
  return [...new Set(violations)]
}

function listTs(dir: string): string[] {
  const out: string[] = []
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry)
    if (statSync(full).isDirectory()) {
      if (entry === "__tests__") continue
      out.push(...listTs(full))
    } else if (entry.endsWith(".ts") && !entry.endsWith(".test.ts")) {
      out.push(full)
    }
  }
  return out
}

describe("vendor spend basis: source scan", () => {
  it("scans the vendor-reachable action files and the vendor lib files", () => {
    const actionFiles = listTs(path.join(REPO_ROOT, "lib/actions"))
    const scanned = actionFiles.filter((f) => /\b(requireVendor|requireVendorDivisionScope|requireContractScope)\(/.test(readFileSync(f, "utf8")))
    expect(scanned.length).toBeGreaterThan(20)
    const violations: string[] = []
    for (const full of scanned) {
      const rel = path.relative(REPO_ROOT, full)
      violations.push(...scanSource(rel, readFileSync(full, "utf8"), false))
    }
    for (const rel of VENDOR_LIB_FILES) {
      violations.push(...scanSource(rel, readFileSync(path.join(REPO_ROOT, rel), "utf8"), true))
    }
    expect(violations).toEqual([])
  })

  it("finds the timeline and projection calls it guards, so the scan is not vacuous", () => {
    const seen = new Set<string>()
    for (const rel of [
      "lib/actions/contracts/accrual.ts",
      "lib/actions/vendor-reports/audit-trail.ts",
      ...VENDOR_LIB_FILES,
    ]) {
      const text = readFileSync(path.join(REPO_ROOT, rel), "utf8")
      for (const name of Object.keys(BASIS_LOADERS)) if (text.includes(`${name}(`)) seen.add(name)
    }
    expect(seen).toEqual(new Set(["buildAccrualTimelineForContract", "loadContractOpenPeriodProjection"]))
  })

  describe("self-test", () => {
    const vendorFn = (body: string) => `
      import { requireVendor } from "@/lib/actions/auth"
      export async function vendorThing(id: string) {
        const { vendor } = await requireVendor()
        ${body}
      }
    `

    it("passes a literal null facility", () => {
      expect(scanSource("x.ts", vendorFn("return loadContractOpenPeriodProjection(c, null, asOf)"), false)).toEqual([])
    })

    it("flags a facility id passed on a vendor path", () => {
      expect(
        scanSource("x.ts", vendorFn("return buildAccrualTimelineForContract(c, vendor.facilityId)"), false),
      ).toHaveLength(1)
    })

    it("flags accrual requested with a non-null facility", () => {
      expect(
        scanSource(
          "x.ts",
          vendorFn('return loadContractOpenPeriodProjection(c, scope.kind === "facility" ? scope.facilityId : null, asOf, "accrual")'),
          false,
        ),
      ).toEqual(["x.ts:vendorThing asks loadContractOpenPeriodProjection for accrual with a facility"])
    })

    it("accepts a ternary or a nullable parameter that is null on the vendor branch", () => {
      expect(
        scanSource(
          "x.ts",
          vendorFn('const f = scope.kind === "facility" ? scope.facilityId : null\nreturn loadTermOpenWindowSpend({ callerFacilityId: f })'),
          false,
        ),
      ).toEqual([])
      expect(
        scanSource(
          "x.ts",
          `export async function load(c: C, callerFacilityId: string | null) {
            return buildAccrualTimelineForContract(c, callerFacilityId)
          }`,
          true,
        ),
      ).toEqual([])
    })

    it("flags a facility-only spend loader on a vendor path, through a same-file helper", () => {
      const src = `
        import { requireVendor } from "@/lib/actions/auth"
        import { loadContractsCurrentSpend } from "@/lib/contracts/contract-current-spend"
        async function helper(c: C) { return loadContractsCurrentSpend([c], "f") }
        export async function vendorThing() { await requireVendor(); return helper(c) }
      `
      expect(scanSource("x.ts", src, false)).toEqual([
        "x.ts: imports loadContractsCurrentSpend",
        "x.ts:helper uses loadContractsCurrentSpend",
      ])
    })

    it("allows a facility-only loader in a facility function of a mixed file", () => {
      const src = `
        import { requireVendor, requireFacility } from "@/lib/actions/auth"
        import { loadContractsCurrentSpend } from "@/lib/contracts/contract-current-spend"
        export async function facilityThing() { const { facility } = await requireFacility(); return loadContractsCurrentSpend([c], facility.id) }
        export async function vendorThing() { await requireVendor(); return buildAccrualTimelineForContract(c, null) }
      `
      expect(scanSource("x.ts", src, false)).toEqual([])
    })
  })
})
