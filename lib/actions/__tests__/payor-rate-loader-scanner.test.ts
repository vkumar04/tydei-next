import { describe, expect, it } from "vitest"
import { readFileSync, readdirSync, statSync } from "node:fs"
import { join, relative } from "node:path"

const ROOT = join(__dirname, "..", "..", "..")
const SCAN_ROOTS = ["lib", "app", "components", "hooks", "scripts"]

const SCHEDULE_OWNERS = new Set([
  "lib/case-costing/cpt-rate-map.ts",
  "lib/case-costing/payor-rate-schedule.ts",
])

const COMPATIBILITY_OWNERS = new Set(["lib/case-costing/payor-compatibility.ts"])

const CPT_RATE_READERS: Record<string, string> = {
  "lib/case-costing/payor-rate-schedule.ts": "the canonical rate loader",
  "lib/case-costing/payor-contract-writes.ts": "atomic rate import merges onto the stored rates",
  "lib/actions/payor-contracts.ts": "facility payor-contract list shows each contract's rates",
  "lib/actions/admin/payor-contracts.ts": "admin detail dialog shows one contract's rates",
}

const STORED_REIMBURSEMENT_READERS: Record<string, string> = {
  "lib/actions/imports/case-costing-import.ts":
    "rewrites the stored margin column after a supply import; it shows nothing",
  "lib/case-costing/stranded-payor-links.ts":
    "counts linked cases with no stored reimbursement; it prices nothing",
}

const CASE_READ = /(?:prisma|tx)\.case\.(?:findMany|findFirst|findFirstOrThrow|findUnique|findUniqueOrThrow|aggregate|groupBy)\(/

const PAYOR_CALL =
  /(?:prisma|tx)\.payorContract\.(?:findMany|findFirst|findFirstOrThrow|findUnique|findUniqueOrThrow|count|groupBy|aggregate)\(/g

function files(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name === "generated" || name === "__tests__") continue
    const path = join(dir, name)
    if (statSync(path).isDirectory()) files(path, out)
    else if (/\.(ts|tsx)$/.test(name) && !/\.test\./.test(name)) out.push(path)
  }
  return out
}

function callBody(src: string, index: number, openLen: number): string {
  let i = index + openLen
  let depth = 1
  while (i < src.length && depth > 0) {
    if (src[i] === "(") depth++
    else if (src[i] === ")") depth--
    i++
  }
  return src.slice(index, i)
}

function scan() {
  const scheduleBuilders: string[] = []
  const rawRateReads: string[] = []
  const storedActive: string[] = []
  const unselectedReads: string[] = []
  const pricingWithoutPayor: string[] = []
  const pricingWithoutLink: string[] = []
  const compatibilityWithoutLink: string[] = []
  const directClassifiers: string[] = []
  const storedReimbursementReads: string[] = []
  const storedMarginReads: string[] = []
  for (const root of SCAN_ROOTS) {
    for (const path of files(join(ROOT, root))) {
      const rel = relative(ROOT, path)
      const src = readFileSync(path, "utf8")
      const lineOf = (i: number) => `${rel}:${src.slice(0, i).split("\n").length}`
      for (const m of src.matchAll(/\bbuildCptRateSchedule\(/g)) {
        if (!SCHEDULE_OWNERS.has(rel)) scheduleBuilders.push(lineOf(m.index ?? 0))
      }
      if (!SCHEDULE_OWNERS.has(rel)) {
        for (const m of src.matchAll(/\bresolveCaseReimbursement\(/g)) {
          const body = callBody(src, m.index ?? 0, m[0].length)
          if (!/\bpayorClass\b/.test(body)) pricingWithoutPayor.push(lineOf(m.index ?? 0))
          if (!/\bpayorContractId\b/.test(body)) pricingWithoutLink.push(lineOf(m.index ?? 0))
        }
      }
      if (/\bcasesCompatibleWithPayorContract\(/.test(src) && !COMPATIBILITY_OWNERS.has(rel)) {
        for (const m of src.matchAll(/\bcompatible\(/g)) {
          const body = callBody(src, m.index ?? 0, m[0].length)
          if (!/\bpayorClass\b/.test(body) || !/\bpayorContractId\b/.test(body)) {
            compatibilityWithoutLink.push(lineOf(m.index ?? 0))
          }
        }
        if (!/\bcompatible\(/.test(src)) compatibilityWithoutLink.push(rel)
      }
      if (
        CASE_READ.test(src) &&
        /\btotalReimbursement\b/.test(src) &&
        !/\bresolveCaseReimbursement\(/.test(src) &&
        !STORED_REIMBURSEMENT_READERS[rel]
      ) {
        storedReimbursementReads.push(rel)
      }
      if (CASE_READ.test(src)) {
        for (const m of src.matchAll(/Number\(\s*\w+\.margin\b/g)) {
          storedMarginReads.push(lineOf(m.index ?? 0))
        }
      }
      if (!rel.startsWith("lib/case-costing/")) {
        for (const m of src.matchAll(/\bclassifyPayorClass\(/g)) {
          directClassifiers.push(lineOf(m.index ?? 0))
        }
      }
      for (const m of src.matchAll(PAYOR_CALL)) {
        const body = callBody(src, m.index ?? 0, m[0].length)
        const at = lineOf(m.index ?? 0)
        if (/cptRates/.test(body) && !CPT_RATE_READERS[rel]) rawRateReads.push(at)
        if (/status:\s*"active"/.test(body) && /cptRates/.test(body)) storedActive.push(at)
        if (/findMany|findFirst/.test(m[0]) && !/select:/.test(body)) unselectedReads.push(at)
      }
    }
  }
  return {
    scheduleBuilders,
    rawRateReads,
    storedActive,
    unselectedReads,
    pricingWithoutPayor,
    pricingWithoutLink,
    compatibilityWithoutLink,
    directClassifiers,
    storedReimbursementReads,
    storedMarginReads,
  }
}

describe("payor CPT rates are loaded through one canonical helper", () => {
  const found = scan()

  it("only the canonical loader builds a rate schedule", () => {
    expect(found.scheduleBuilders).toEqual([])
  })

  it("no other file reads cptRates straight off payorContract", () => {
    expect(found.rawRateReads).toEqual([])
  })

  it("no rate read filters on the stored 'active' status alone", () => {
    expect(found.storedActive).toEqual([])
  })

  it("every payorContract list/first read names its columns", () => {
    expect(found.unselectedReads).toEqual([])
  })

  it("every case-pricing call passes the case's payorClass", () => {
    expect(found.pricingWithoutPayor).toEqual([])
  })

  it("every case-pricing call passes the case's payorContractId", () => {
    expect(found.pricingWithoutLink).toEqual([])
  })

  it("every single-contract compatibility check passes payorClass and payorContractId", () => {
    expect(found.compatibilityWithoutLink).toEqual([])
  })

  it("payor-mix surfaces classify through casePayorMixClass, never classifyPayorClass directly", () => {
    expect(found.directClassifiers).toEqual([])
    for (const rel of [
      "lib/pdf/surgeon-scorecard-data.ts",
      "lib/actions/case-costing/surgeons.ts",
      "lib/actions/case-costing/payor-mix.ts",
    ]) {
      const src = readFileSync(join(ROOT, rel), "utf8")
      expect(src, `${rel}`).toMatch(/casePayorMixClass\(/)
    }
  })

  it("no file reads a case's stored reimbursement without resolving it", () => {
    expect(found.storedReimbursementReads).toEqual([])
  })

  it("no case reader shows the stored margin column", () => {
    expect(found.storedMarginReads).toEqual([])
  })

  it("every reimbursement read in the case actions goes through the resolver", () => {
    const src = readFileSync(join(ROOT, "lib/actions/cases.ts"), "utf8")
    const reads = [...src.matchAll(/Number\(c\.totalReimbursement\)/g)]
    expect(reads.length).toBeGreaterThan(0)
    for (const m of reads) {
      expect(src.slice(0, m.index).trimEnd().endsWith("storedReimbursement:")).toBe(true)
    }
  })

  it("every case-pricing surface calls loadPayorRateSchedule", () => {
    const surfaces = [
      "lib/actions/cases.ts",
      "lib/actions/case-costing/cases-list.ts",
      "lib/actions/case-costing/payor-mix.ts",
      "lib/actions/case-costing/true-margin.ts",
      "lib/actions/case-costing/surgeons.ts",
      "lib/pdf/surgeon-scorecard-data.ts",
      "lib/actions/facility-analysis-data.ts",
      "lib/actions/vendor-prospective.ts",
      "scripts/qa-sanity.ts",
    ]
    for (const rel of surfaces) {
      const src = readFileSync(join(ROOT, rel), "utf8")
      expect(src, `${rel}`).toMatch(/loadPayorRateSchedule\(/)
      expect(src, `${rel}`).toMatch(/resolveCaseReimbursement\(/)
    }
  })

  it("single-contract margin surfaces load through the canonical helper", () => {
    for (const rel of [
      "lib/actions/payor-contracts.ts",
      "lib/actions/case-costing/payor-margin.ts",
    ]) {
      const src = readFileSync(join(ROOT, rel), "utf8")
      expect(src, `${rel}`).toMatch(/loadPayorContractRateSchedule\(/)
      expect(src, `${rel}`).toMatch(/casesCompatibleWithPayorContract\(/)
      expect(src, `${rel}`).toMatch(/resolveCaseReimbursement\(/)
      expect(src, `${rel}`).toMatch(/payorContractTermContains\(contract, /)
      expect(src, `${rel}`).toMatch(/pricedCaseMargin\(/)
      expect(src, `${rel}`).not.toMatch(/\b(rateAsOf|lookupReimbursement)\(/)
    }
  })

  it("every write that links, moves, edits or deletes a payor contract locks its row first", () => {
    for (const [rel, minimum] of [
      ["lib/actions/case-costing/payor-link.ts", 1],
      ["lib/actions/facility-payor-contracts.ts", 2],
      ["lib/actions/admin/payor-contracts.ts", 3],
      ["lib/case-costing/payor-contract-writes.ts", 2],
    ] as const) {
      const src = readFileSync(join(ROOT, rel), "utf8")
      expect(src.match(/\blockPayorContractRow\(/g)?.length ?? 0, `${rel}`).toBeGreaterThanOrEqual(minimum)
    }
    const writes = readFileSync(join(ROOT, "lib/case-costing/payor-contract-writes.ts"), "utf8")
    expect(writes).toMatch(/FROM payor_contract WHERE id = \$\{scope\.id\} AND "facilityId" = \$\{scope\.facilityId\} FOR UPDATE/)
  })

  it("only the canonical loader turns the eligible statuses into a where clause", () => {
    const owners = new Set([
      "lib/case-costing/payor-contract-term.ts",
      "lib/case-costing/payor-rate-schedule.ts",
    ])
    const offenders: string[] = []
    for (const root of SCAN_ROOTS) {
      for (const path of files(join(ROOT, root))) {
        const rel = relative(ROOT, path)
        if (owners.has(rel)) continue
        if (/PAYOR_RATE_ELIGIBLE_STATUSES/.test(readFileSync(path, "utf8"))) offenders.push(rel)
      }
    }
    expect(offenders).toEqual([])
  })

  it("every allowlisted file still exists", () => {
    for (const rel of [
      ...SCHEDULE_OWNERS,
      ...Object.keys(CPT_RATE_READERS),
      ...Object.keys(STORED_REIMBURSEMENT_READERS),
    ]) {
      expect(() => statSync(join(ROOT, rel)), `${rel}`).not.toThrow()
    }
  })
})
