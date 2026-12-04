import { describe, it, expect } from "vitest"
import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"

const ROOT = join(import.meta.dirname, "..", "..", "..")
const ENTRY = "lib/ai/tools.ts"

const CONTRACT_PERIOD_READS: { label: string; pattern: RegExp }[] = [
  { label: "contractPeriod model", pattern: /\bcontractPeriods?\s*\./ },
  { label: "contract.periods relation", pattern: /\bperiods\s*:\s*(\{|true\b)/ },
  { label: "contract_period table", pattern: /\bcontract_period\b/ },
]

function aiImports(source: string): string[] {
  const out: string[] = []
  for (const m of source.matchAll(/from\s+["']@\/(lib\/ai\/[^"']+)["']/g)) {
    out.push(m[1]!)
  }
  return out
}

function resolveModule(spec: string): string | null {
  for (const candidate of [`${spec}.ts`, `${spec}/index.ts`]) {
    if (existsSync(join(ROOT, candidate))) return candidate
  }
  return null
}

function aiToolFiles(): string[] {
  const seen = new Set<string>([ENTRY])
  const queue = [ENTRY]
  while (queue.length > 0) {
    const file = queue.shift()!
    for (const spec of aiImports(readFileSync(join(ROOT, file), "utf8"))) {
      const resolved = resolveModule(spec)
      if (resolved && !seen.has(resolved)) {
        seen.add(resolved)
        queue.push(resolved)
      }
    }
  }
  return [...seen].sort()
}

function contractPeriodReads(source: string): string[] {
  const hits: string[] = []
  source.split("\n").forEach((line, i) => {
    for (const { label, pattern } of CONTRACT_PERIOD_READS) {
      if (pattern.test(line)) hits.push(`${i + 1}: ${label}: ${line.trim()}`)
    }
  })
  return hits
}

describe("AI chat tools never read ContractPeriod", () => {
  it("covers the tool file and the AI helpers it imports", () => {
    const files = aiToolFiles()
    expect(files).toContain(ENTRY)
    expect(files).toContain("lib/ai/facility-contract-performance.ts")
    expect(files).toContain("lib/ai/facility-optimization-suggestions.ts")
    expect(files).toContain("lib/ai/facility-rebate-totals.ts")
    expect(files).toContain("lib/ai/facility-spend-analysis.ts")
    expect(files).toContain("lib/ai/vendor-contract-performance.ts")
  })

  it("no AI tool file queries contract_period", () => {
    const offenders: string[] = []
    for (const file of aiToolFiles()) {
      for (const hit of contractPeriodReads(readFileSync(join(ROOT, file), "utf8"))) {
        offenders.push(`${file}:${hit}`)
      }
    }
    expect(offenders).toEqual([])
  })

  it("flags each way of reading the table", () => {
    expect(contractPeriodReads("const p = await prisma.contractPeriod.findFirst({ where })")).toHaveLength(1)
    expect(contractPeriodReads("await tx.contractPeriod.findMany()")).toHaveLength(1)
    expect(contractPeriodReads("include: { periods: { orderBy: { periodStart: \"desc\" }, take: 1 } }")).toHaveLength(1)
    expect(contractPeriodReads("select: { periods: true }")).toHaveLength(1)
    expect(contractPeriodReads("await prisma.$queryRaw`SELECT * FROM contract_period`")).toHaveLength(1)
    expect(contractPeriodReads("const openPeriods = projection.terms")).toEqual([])
    expect(contractPeriodReads("loadContractOpenPeriodProjection(contract, null, asOf)")).toEqual([])
  })
})
