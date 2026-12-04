import { describe, it, expect } from "vitest"
import { existsSync, readFileSync } from "node:fs"
import { dirname, join, relative } from "node:path"

const ROOT = join(import.meta.dirname, "..", "..", "..")
const ENTRY = "lib/ai/tools.ts"

const KNOWN_READERS_OUTSIDE_TOOL_PATHS: Record<string, string> = {
  "lib/contracts/contract-current-spend.ts":
    "Reached only through lib/dashboard/kpi-summary.ts → lib/dashboard/rebate-yield.ts, which loadDashboardKPISummary calls. The AI tools import kpi-summary for loadFacilityDashboardRebateRows, which reads the rebate table only.",
}

const CONTRACT_PERIOD_READS: { label: string; pattern: RegExp }[] = [
  { label: "contractPeriod model", pattern: /\bcontractPeriods?\s*\??\.\s*[A-Za-z]/g },
  { label: "contract.periods relation", pattern: /["']?\bperiods["']?\s*:\s*(\{|true\b)/g },
  { label: "contract_period table", pattern: /\bcontract_period\b/g },
]

const IMPORT_PATTERN =
  /(?:^|\n)\s*(import|export)\s+(type\s+)?(?:[^"';]*?\sfrom\s+)?["']([^"']+)["']/g

function resolveSpecifier(fromFile: string, spec: string): string | null {
  let base: string
  if (spec.startsWith("@/")) base = spec.slice(2)
  else if (spec.startsWith("./") || spec.startsWith("../")) {
    base = relative(ROOT, join(ROOT, dirname(fromFile), spec))
  } else return null
  for (const candidate of [`${base}.ts`, `${base}.tsx`, `${base}/index.ts`]) {
    if (existsSync(join(ROOT, candidate))) return candidate
  }
  return null
}

function runtimeImports(fromFile: string, source: string): string[] {
  const out: string[] = []
  for (const m of source.matchAll(IMPORT_PATTERN)) {
    if (m[2]) continue
    const resolved = resolveSpecifier(fromFile, m[3]!)
    if (!resolved || !resolved.startsWith("lib/") || resolved.startsWith("lib/generated/")) continue
    out.push(resolved)
  }
  return out
}

function toolImportGraph(): Map<string, number> {
  const depth = new Map<string, number>([[ENTRY, 0]])
  const queue = [ENTRY]
  while (queue.length > 0) {
    const file = queue.shift()!
    for (const next of runtimeImports(file, readFileSync(join(ROOT, file), "utf8"))) {
      if (depth.has(next)) continue
      depth.set(next, depth.get(file)! + 1)
      queue.push(next)
    }
  }
  return depth
}

function lineOf(source: string, index: number): number {
  return source.slice(0, index).split("\n").length
}

function contractPeriodReads(source: string): string[] {
  const hits: string[] = []
  for (const { label, pattern } of CONTRACT_PERIOD_READS) {
    for (const m of source.matchAll(pattern)) {
      hits.push(`${lineOf(source, m.index ?? 0)}: ${label}`)
    }
  }
  return hits
}

describe("AI chat tools never read ContractPeriod", () => {
  const graph = toolImportGraph()
  const files = [...graph.keys()].sort()

  it("follows the tool file through lib/ai and into the lib modules it imports", () => {
    for (const f of [
      "lib/ai/facility-contract-performance.ts",
      "lib/ai/facility-optimization-suggestions.ts",
      "lib/ai/facility-rebate-totals.ts",
      "lib/ai/facility-spend-analysis.ts",
      "lib/ai/vendor-contract-performance.ts",
      "lib/contracts/open-period-projection.ts",
      "lib/contracts/open-period-tier-progress.ts",
      "lib/contracts/contract-matched-spend.ts",
      "lib/dashboard/kpi-summary.ts",
      "lib/dashboard/rebate-agg.ts",
      "lib/rebate-optimizer/facility-opportunities.ts",
      "lib/contracts/accrual-timeline/build-timeline.ts",
    ]) {
      expect(files).toContain(f)
    }
    expect(Math.max(...graph.values())).toBeGreaterThanOrEqual(3)
  })

  it("no module reachable from the AI tools queries contract_period", () => {
    const offenders: string[] = []
    for (const file of files) {
      if (file in KNOWN_READERS_OUTSIDE_TOOL_PATHS) continue
      for (const hit of contractPeriodReads(readFileSync(join(ROOT, file), "utf8"))) {
        offenders.push(`${file}:${hit}`)
      }
    }
    expect(offenders).toEqual([])
  })

  it("keeps the known out-of-path reader out of lib/ai and its exemption current", () => {
    for (const file of Object.keys(KNOWN_READERS_OUTSIDE_TOOL_PATHS)) {
      expect(files).toContain(file)
      expect(contractPeriodReads(readFileSync(join(ROOT, file), "utf8")).length).toBeGreaterThan(0)
    }
    for (const file of files.filter((f) => f.startsWith("lib/ai/"))) {
      const direct = runtimeImports(file, readFileSync(join(ROOT, file), "utf8"))
      for (const exempt of Object.keys(KNOWN_READERS_OUTSIDE_TOOL_PATHS)) {
        expect(direct, `${file} imports ${exempt}`).not.toContain(exempt)
      }
    }
    const aiTotals = readFileSync(join(ROOT, "lib/ai/facility-rebate-totals.ts"), "utf8")
    expect(aiTotals).not.toContain("loadDashboardKPISummary")
    expect(aiTotals).not.toContain("loadFacilityRebateYield")
  })

  it("flags each way of reading the table", () => {
    expect(contractPeriodReads("const p = await prisma.contractPeriod.findFirst({ where })")).toHaveLength(1)
    expect(contractPeriodReads("await tx.contractPeriod.findMany()")).toHaveLength(1)
    expect(contractPeriodReads("await db.contractPeriod\n  .findMany()")).toHaveLength(1)
    expect(contractPeriodReads("include: { periods: { orderBy: { periodStart: \"desc\" }, take: 1 } }")).toHaveLength(1)
    expect(contractPeriodReads("include: {\n  periods:\n    {\n      take: 1,\n    },\n}")).toHaveLength(1)
    expect(contractPeriodReads("select: { periods: true }")).toHaveLength(1)
    expect(contractPeriodReads("select: {\n  periods:\n    true,\n}")).toHaveLength(1)
    expect(contractPeriodReads("await prisma.$queryRaw`SELECT * FROM contract_period`")).toHaveLength(1)
    expect(contractPeriodReads("const openPeriods = projection.terms")).toEqual([])
    expect(contractPeriodReads("loadContractOpenPeriodProjection(contract, null, asOf)")).toEqual([])
    expect(contractPeriodReads("const periods = buildPeriods()")).toEqual([])
  })

  it("follows relative and alias imports, and skips type-only imports", () => {
    const src = [
      'import { a } from "./facility-rebate-totals"',
      'import { b } from "../contracts/open-period-projection"',
      'import type { C } from "@/lib/contracts/contract-current-spend"',
      'export { d } from "@/lib/dashboard/rebate-agg"',
      'import {\n  e,\n  f,\n} from "@/lib/contracts/contract-matched-spend"',
      'import { g } from "zod"',
    ].join("\n")
    expect(runtimeImports("lib/ai/tools.ts", src).sort()).toEqual([
      "lib/ai/facility-rebate-totals.ts",
      "lib/contracts/contract-matched-spend.ts",
      "lib/contracts/open-period-projection.ts",
      "lib/dashboard/rebate-agg.ts",
    ])
  })
})
