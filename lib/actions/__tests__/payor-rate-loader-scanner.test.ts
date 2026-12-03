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
  "lib/actions/imports/case-costing-import.ts#ingestCaseSuppliesCSV":
    "rewrites the stored margin column after a supply import; it shows nothing",
}

const CASE_READ =
  /\b\w+\.case\.(?:findMany|findFirst|findFirstOrThrow|findUnique|findUniqueOrThrow|aggregate|groupBy)\(/
const CASE_ROW_READ =
  /\b\w+\.case\.(?:findMany|findFirst|findFirstOrThrow|findUnique|findUniqueOrThrow)\(/g
const CASE_RELATION = /\bcases?:\s*(?:true\b|\{)/
const FULL_ROW_CASE_RELATION = /\bcases?:\s*(?:true\b|\{\s*(?:include|where|orderBy|take)\b)/
const SELECTED_STORED_REIMBURSEMENT =
  /\btotalReimbursement:\s*true\b|_(?:sum|avg|min|max):\s*\{[^}]*\btotalReimbursement\b/
const PAYOR_CONTRACT_WRITE =
  /\b\w+\.payorContract\.(?:update|updateMany|delete|deleteMany|upsert)\(/g
const CASE_WRITE = /\b\w+\.case\.(?:update|updateMany|upsert|create|createMany|createManyAndReturn)\(/g
const CASE_QUERY =
  /\b\w+\.case\.(?:findMany|findFirst|findFirstOrThrow|findUnique|findUniqueOrThrow|aggregate|groupBy|count)\(/g
const DESTRUCTURED_STORED_REIMBURSEMENT =
  /\{[^{}]*\btotalReimbursement\b[^{}]*\}\s*(?:=(?![=>])|\)\s*=>)/
const RELATION_FILTERED_ON_STORED_REIMBURSEMENT =
  /\btotalReimbursement:\s*(?:\{|"(?:asc|desc)")/
const LINK_ASSIGNMENT = /\bpayorContractId\b\s*(?::\s*(?!\s|null\b)|[,}])/
const CHUNK_START =
  /^(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s+(\w+)|^(?:export\s+)?const\s+(\w+)\s*(?::[^=\n]+)?=/gm

interface Chunk {
  name: string
  start: number
  text: string
  isConst: boolean
}

function topLevelChunks(src: string): Chunk[] {
  const starts = [...src.matchAll(CHUNK_START)].map((m) => ({
    name: m[1] ?? m[2] ?? "",
    start: m.index ?? 0,
    isConst: m[2] !== undefined,
  }))
  const chunks: Chunk[] = []
  if (starts.length === 0 || starts[0]!.start > 0) {
    chunks.push({
      name: "",
      start: 0,
      text: src.slice(0, starts[0]?.start ?? src.length),
      isConst: false,
    })
  }
  starts.forEach((s, i) => {
    chunks.push({ ...s, text: src.slice(s.start, starts[i + 1]?.start ?? src.length) })
  })
  return chunks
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

function isFullRowRead(body: string): boolean {
  return /\binclude:/.test(body) || !/\bselect:/.test(body)
}

function loadsFullCaseRow(text: string): boolean {
  for (const m of text.matchAll(CASE_ROW_READ)) {
    if (isFullRowRead(callBody(text, m.index ?? 0, m[0].length))) return true
  }
  return FULL_ROW_CASE_RELATION.test(text)
}

function queriesStoredReimbursement(text: string): boolean {
  for (const m of text.matchAll(CASE_QUERY)) {
    if (/\btotalReimbursement\b/.test(callBody(text, m.index ?? 0, m[0].length))) return true
  }
  return CASE_RELATION.test(text) && RELATION_FILTERED_ON_STORED_REIMBURSEMENT.test(text)
}

function fullCaseRowBindings(text: string): string[] {
  const names: string[] = []
  for (const m of text.matchAll(CASE_ROW_READ)) {
    const at = m.index ?? 0
    if (!isFullRowRead(callBody(text, at, m[0].length))) continue
    const before = text.slice(0, at)
    if (/\breturn\s+(?:serialize\(\s*)?(?:await\s+)?$/.test(before)) names.push("")
    const single = /(?:const|let)\s+(\w+)\s*=\s*(?:await\s+)?$/.exec(before)
    if (single) names.push(single[1]!)
    const tuples = [
      ...before.matchAll(/(?:const|let)\s+\[([^\]]*)\]\s*=\s*await\s+Promise\.all\(/g),
    ]
    const tuple = tuples[tuples.length - 1]
    if (tuple) {
      const start = tuple.index ?? 0
      if (start + callBody(text, start, tuple[0].length).length > at) {
        names.push(...tuple[1]!.split(",").map((n) => n.trim()).filter(Boolean))
      }
    }
  }
  return names
}

function braceBody(text: string, open: number): string {
  let i = open + 1
  let depth = 1
  while (i < text.length && depth > 0) {
    if (text[i] === "{") depth++
    else if (text[i] === "}") depth--
    i++
  }
  return text.slice(open, i)
}

function returnedObjects(text: string): string[] {
  return [...text.matchAll(/\breturn\s+(?:\w+\(\s*)?\{/g)].map((m) =>
    braceBody(text, (m.index ?? 0) + m[0].length - 1),
  )
}

function exposesFullCaseRow(text: string): boolean {
  const objects = returnedObjects(text)
  for (const name of fullCaseRowBindings(text)) {
    if (name === "") return true
    if (new RegExp(`\\breturn\\s+(?:serialize\\(\\s*)?${name}\\s*[);,\\n}]`).test(text)) return true
    if (new RegExp(`\\.\\.\\.${name}\\b`).test(text)) return true
    if (new RegExp(`[\\w.]\\(\\s*(?:[^()]*,\\s*)?${name}\\s*[,)]`).test(text)) return true
    const member = new RegExp(`[{,]\\s*(?:\\w+\\s*:\\s*)?${name}\\s*[,}]`)
    if (objects.some((o) => member.test(o))) return true
    for (const m of text.matchAll(
      new RegExp(`\\b${name}\\s*\\.(?:map|flatMap|filter)\\(\\s*\\(?\\s*(\\w+)`, "g"),
    )) {
      if (new RegExp(`\\.\\.\\.${m[1]}\\b`).test(text)) return true
    }
  }
  return false
}

const STORED_REIMBURSEMENT_ACCESS =
  /\.totalReimbursement\b|\[\s*["'`]totalReimbursement["'`]\s*\]/

function readsStoredReimbursement(text: string, selectConstants: readonly string[] = []): boolean {
  if (queriesStoredReimbursement(text)) return true
  if (!CASE_READ.test(text) && !CASE_RELATION.test(text)) return false
  if (SELECTED_STORED_REIMBURSEMENT.test(text)) return true
  if (selectConstants.some((name) => new RegExp(`\\b${name}\\b`).test(text))) return true
  return (
    loadsFullCaseRow(text) &&
    (STORED_REIMBURSEMENT_ACCESS.test(text) ||
      DESTRUCTURED_STORED_REIMBURSEMENT.test(text) ||
      exposesFullCaseRow(text))
  )
}

function isStoredSelectConstant(c: Chunk): boolean {
  return (
    c.isConst &&
    c.name !== "" &&
    !CASE_READ.test(c.text) &&
    /\btotalReimbursement:\s*true\b/.test(c.text)
  )
}

function storedSelectConstants(chunks: readonly Chunk[]): string[] {
  return chunks.filter(isStoredSelectConstant).map((c) => c.name)
}

function exportedStoredSelectConstants(src: string): string[] {
  return topLevelChunks(src)
    .filter((c) => isStoredSelectConstant(c) && /^export\s/.test(c.text))
    .map((c) => c.name)
}

function importedStoredSelectConstants(src: string, exported: ReadonlySet<string>): string[] {
  const names: string[] = []
  for (const m of src.matchAll(/\bimport\s+(?:type\s+)?\{([^}]*)\}\s*from\b/g)) {
    for (const part of m[1]!.split(",")) {
      const [original, alias] = part.trim().replace(/^type\s+/, "").split(/\s+as\s+/)
      if (original && exported.has(original)) names.push(alias ?? original)
    }
  }
  return names
}

function storedReimbursementReaders(
  src: string,
  exportedConstants: ReadonlySet<string> = new Set(),
): string[] {
  const chunks = topLevelChunks(src)
  const imported = importedStoredSelectConstants(src, exportedConstants)
  const constants = storedSelectConstants(chunks)
  return chunks
    .filter((c) =>
      readsStoredReimbursement(c.text, [
        ...imported,
        ...constants.filter((name) => name !== c.name),
      ]),
    )
    .map((c) => c.name)
}

const LINK_CONNECT = /\bpayorContract:\s*\{\s*connect\b/
const CASE_WRITE_PAYLOAD = /\b(?:data|create|update)\b\s*[:,}]/
const OPAQUE_PAYLOAD =
  /(?:^|[{,]\s*)(?:data|create|update)\s*[,}]|\b(?:data|create|update):\s*(?![\s{])|\.\.\.\w/

function setsPayorLink(text: string): boolean {
  return LINK_ASSIGNMENT.test(text) || LINK_CONNECT.test(text)
}

function caseWriteLinks(chunk: Chunk, body: string, chunks: readonly Chunk[]): boolean {
  const payloadAt = body.search(CASE_WRITE_PAYLOAD)
  if (payloadAt < 0) return false
  const payload = body.slice(payloadAt)
  if (setsPayorLink(payload)) return true
  if (!OPAQUE_PAYLOAD.test(payload)) return false
  if (setsPayorLink(chunk.text)) return true
  return chunks.some(
    (helper) =>
      helper !== chunk &&
      helper.name !== "" &&
      new RegExp(`\\b${helper.name}\\(`).test(chunk.text) &&
      setsPayorLink(helper.text),
  )
}

function unlockedCaseLinkWrites(chunk: Chunk, chunks: readonly Chunk[] = [chunk]): number[] {
  const locked = chunk.text.search(/\blockPayorContractRow\(/)
  const hits: number[] = []
  for (const m of chunk.text.matchAll(CASE_WRITE)) {
    const at = m.index ?? 0
    const body = callBody(chunk.text, at, m[0].length)
    if (caseWriteLinks(chunk, body, chunks) && !(locked >= 0 && locked < at)) hits.push(at)
  }
  return hits
}

function rawCaseSqlReads(src: string): number[] {
  const hits: number[] = []
  for (const m of src.matchAll(/`[^`]*\bcase_record\b[^`]*`/g)) {
    if (/totalReimbursement|"margin"|\bmargin\b/.test(m[0])) hits.push(m.index ?? 0)
  }
  return hits
}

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

function allScannedSources(): string[] {
  return SCAN_ROOTS.flatMap((root) => files(join(ROOT, root))).map((path) =>
    readFileSync(path, "utf8"),
  )
}

function scan() {
  const exportedSelects = new Set(allScannedSources().flatMap(exportedStoredSelectConstants))
  const scheduleBuilders: string[] = []
  const rawRateReads: string[] = []
  const storedActive: string[] = []
  const unselectedReads: string[] = []
  const pricingWithoutPayor: string[] = []
  const pricingWithoutLink: string[] = []
  const pricingWithoutBasis: string[] = []
  const compatibilityWithoutLink: string[] = []
  const directClassifiers: string[] = []
  const storedReimbursementReads: string[] = []
  const storedMarginReads: string[] = []
  const rawStoredReads: string[] = []
  const unlockedPayorWrites: string[] = []
  const usedReaderAllowances = new Set<string>()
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
          const after = src.slice((m.index ?? 0) + body.length, (m.index ?? 0) + body.length + 40)
          if (/^\s*\??\.amount\b/.test(after)) pricingWithoutBasis.push(lineOf(m.index ?? 0))
        }
        if (
          /\bresolveCaseReimbursement\(/.test(src) &&
          !/\bpricedCaseFields\(|\.basis\b/.test(src)
        ) {
          pricingWithoutBasis.push(rel)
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
      const chunks = topLevelChunks(src)
      const resolvers = chunks.filter((c) => /\bresolveCaseReimbursement\(/.test(c.text))
      const readers = new Set(storedReimbursementReaders(src, exportedSelects))
      for (const chunk of chunks) {
        if (!readers.has(chunk.name)) continue
        const resolves = resolvers.some(
          (r) =>
            r === chunk ||
            (r.name !== "" && new RegExp(`\\b${r.name}\\(`).test(chunk.text)),
        )
        if (resolves) continue
        const key = `${rel}#${chunk.name}`
        if (STORED_REIMBURSEMENT_READERS[key]) {
          usedReaderAllowances.add(key)
          continue
        }
        storedReimbursementReads.push(key)
      }
      for (const index of rawCaseSqlReads(src)) rawStoredReads.push(lineOf(index))
      for (const chunk of chunks) {
        const locked = chunk.text.search(/\blockPayorContractRow\(/)
        const isLocked = (at: number) => locked >= 0 && locked < at
        for (const m of chunk.text.matchAll(PAYOR_CONTRACT_WRITE)) {
          if (!isLocked(m.index ?? 0)) unlockedPayorWrites.push(lineOf(chunk.start + (m.index ?? 0)))
        }
        for (const at of unlockedCaseLinkWrites(chunk, chunks)) {
          unlockedPayorWrites.push(lineOf(chunk.start + at))
        }
      }
      if (CASE_READ.test(src) || CASE_RELATION.test(src)) {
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
    pricingWithoutBasis,
    compatibilityWithoutLink,
    directClassifiers,
    storedReimbursementReads,
    storedMarginReads,
    rawStoredReads,
    unlockedPayorWrites,
    unusedReaderAllowances: Object.keys(STORED_REIMBURSEMENT_READERS).filter(
      (k) => !usedReaderAllowances.has(k),
    ),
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

  it("no case-pricing call keeps the amount and drops the basis", () => {
    expect(found.pricingWithoutBasis).toEqual([])
  })

  it("every surface that sums reimbursement reduces it through the basis reducer", () => {
    const reducers: Record<string, RegExp> = {
      "lib/actions/cases.ts": /pricedCaseMargin\(/,
      "lib/actions/case-costing/true-margin.ts": /pricedCaseMargin\(/,
      "lib/actions/case-costing/payor-margin.ts": /pricedCaseMargin\(/,
      "lib/actions/payor-contracts.ts": /pricedCaseMargin\(/,
      "lib/actions/facility-analysis-data.ts": /reimbursementBasisSplit\(/,
      "lib/actions/vendor-prospective.ts": /reimbursementBasisSplit\(/,
      "lib/case-costing/payor-mix.ts": /reimbursementBasisSplit\(/,
      "lib/case-costing/surgeon-derivation.ts": /pricedCaseMargin\(/,
      "lib/case-costing/facility-averages.ts": /pricedCaseMargin\(/,
      "lib/case-costing/surgeon-comparison.ts": /pricedCaseMargin\(/,
      "lib/pdf/surgeon-scorecard-data.ts": /pricedCaseMargin\(/,
      "scripts/qa-sanity.ts": /reimbursementBasisSplit\(/,
    }
    for (const [rel, reducer] of Object.entries(reducers)) {
      expect(readFileSync(join(ROOT, rel), "utf8"), `${rel}`).toMatch(reducer)
    }
    const owner = readFileSync(join(ROOT, "lib/case-costing/priced-margin.ts"), "utf8")
    expect(owner).toMatch(/const split = reimbursementBasisSplit\(cases\)/)
  })

  it("the basis comes from the contract selection, not a second heuristic", () => {
    const resolver = readFileSync(join(ROOT, "lib/case-costing/cpt-rate-map.ts"), "utf8")
    expect(resolver).toMatch(/payorContractSelectionForCase\(contracts, c\)/)
    expect(resolver).toMatch(/basis: selection\.basis/)
    expect(resolver).not.toMatch(/payorNameMatches\([^)]*payorClass/)
    const offenders: string[] = []
    for (const root of SCAN_ROOTS) {
      for (const path of files(join(ROOT, root))) {
        const rel = relative(ROOT, path)
        if (rel.startsWith("lib/case-costing/")) continue
        const src = readFileSync(path, "utf8")
        if (/reimbursementBasis:\s*"(stored|linked|name_matched|pooled|none)"/.test(src)) {
          offenders.push(rel)
        }
        if (/\bbasis:\s*"(stored|linked|name_matched|pooled)"/.test(src)) offenders.push(rel)
      }
    }
    expect(offenders).toEqual([])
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

  it("no function reads a case's stored reimbursement without resolving it", () => {
    expect(found.storedReimbursementReads).toEqual([])
    expect(found.unusedReaderAllowances).toEqual([])
  })

  it("no raw SQL reads the stored reimbursement or margin off case_record", () => {
    expect(found.rawStoredReads).toEqual([])
  })

  it("the stored-reimbursement rule sees any client name, nested relation selects, aggregates and one-hop helpers", () => {
    const reads = (src: string) => storedReimbursementReaders(src).length > 0
    expect(reads("async function a() { return db.case.findMany({ select: { totalReimbursement: true } }) }")).toBe(true)
    expect(reads("async function a() { const c = await client.case.findUniqueOrThrow({ where: { id } }); return Number(c.totalReimbursement) }")).toBe(true)
    expect(reads("async function a() { return prisma.caseSupply.findMany({ select: { case: { select: { totalReimbursement: true } } } }) }")).toBe(true)
    expect(reads("async function a() { return prisma.payorContract.findMany({ select: { id: true, cases: { select: { totalReimbursement: true } } } }) }")).toBe(true)
    expect(reads("async function a() { return prisma.case.aggregate({ _sum: { totalSpend: true, totalReimbursement: true } }) }")).toBe(true)
    expect(reads("async function a() { return prisma.case.findMany({ select: { totalSpend: true } }) }")).toBe(false)
    expect(reads("async function a(rows) { await prisma.case.findMany({ select: { id: true } }); return rows.map((r) => r.totalReimbursement) }")).toBe(false)
    expect(reads("async function a() { const rows = await prisma.case.findMany({ include: { procedures: { select: { cptCode: true } } } }); return rows.map((r) => r.totalReimbursement) }")).toBe(true)
    expect(reads("async function a() { const pc = await prisma.payorContract.findFirst({ select: { id: true, cases: true } }); return pc.cases.map((c) => c.totalReimbursement) }")).toBe(true)
    expect(reads("async function a() { return prisma.case.updateMany({ data: { totalReimbursement: 0 } }) }")).toBe(false)
    expect(rawCaseSqlReads('const q = sql`SELECT "totalReimbursement" FROM case_record WHERE id = ${id}`')).toHaveLength(1)
    expect(rawCaseSqlReads("const q = sql`SELECT sum(margin) FROM case_record`")).toHaveLength(1)
    expect(rawCaseSqlReads('const q = sql`SELECT id FROM case_record WHERE "facilityId" = ${f}`')).toHaveLength(0)
    const split = topLevelChunks(
      "async function read() { return prisma.case.findMany({ select: { totalReimbursement: true } }) }\nfunction price() { return resolveCaseReimbursement(x, s, d) }\n",
    )
    expect(split.map((c) => c.name)).toEqual(["read", "price"])
  })

  it("the stored-reimbursement rule sees a select constant, a destructured read and a filter or sort on the column", () => {
    const readers = (src: string) => storedReimbursementReaders(src)
    expect(
      readers(
        "const caseSelect = { id: true, totalReimbursement: true }\nasync function a() { return prisma.case.findMany({ select: caseSelect }) }\nasync function b() { return prisma.case.findMany({ select: { id: true } }) }\n",
      ),
    ).toEqual(["a"])
    expect(
      readers(
        "const caseSelect = { id: true, totalSpend: true }\nasync function a() { return prisma.case.findMany({ select: caseSelect }) }\n",
      ),
    ).toEqual([])
    expect(
      readers(
        "const supplySelect = { case: { select: { totalReimbursement: true } } } satisfies X\nasync function a() { return prisma.caseSupply.findMany({ select: { ...supplySelect, case: { select: { id: true } } } }) }\n",
      ),
    ).toEqual(["supplySelect", "a"])
    expect(
      readers(
        "async function a() { const { totalReimbursement } = await prisma.case.findUniqueOrThrow({ where: { id } }); return Number(totalReimbursement) }",
      ),
    ).toEqual(["a"])
    expect(
      readers(
        "async function a() { const rows = await prisma.case.findMany({ where: { facilityId } }); return rows.map(({ id, totalReimbursement }) => [id, totalReimbursement]) }",
      ),
    ).toEqual(["a"])
    expect(
      readers(
        "async function a() { return prisma.case.findMany({ where: { totalReimbursement: { gt: 0 } }, select: { id: true } }) }",
      ),
    ).toEqual(["a"])
    expect(
      readers(
        'async function a() { return prisma.case.findMany({ orderBy: { totalReimbursement: "desc" }, select: { id: true } }) }',
      ),
    ).toEqual(["a"])
    expect(
      readers(
        "async function a() { return prisma.case.count({ where: { facilityId, totalReimbursement: { gt: 0 } } }) }",
      ),
    ).toEqual(["a"])
    expect(
      readers('async function a() { return prisma.case.groupBy({ by: ["totalReimbursement"] }) }'),
    ).toEqual(["a"])
    expect(
      readers(
        "async function a() { return prisma.payorContract.findMany({ select: { id: true, cases: { where: { totalReimbursement: { gt: 0 } }, select: { id: true } } } }) }",
      ),
    ).toEqual(["a"])
    expect(readers("async function a() { return prisma.case.count({ where: { facilityId } }) }")).toEqual([])
    expect(
      readers("async function a() { return prisma.case.updateMany({ where: { id }, data: { totalReimbursement: 0 } }) }"),
    ).toEqual([])
  })

  it("the stored-reimbursement rule sees a full case row returned or spread to the caller", () => {
    const readers = (src: string) => storedReimbursementReaders(src)
    expect(readers("async function a() { return prisma.case.findMany({ where: { facilityId } }) }")).toEqual(["a"])
    expect(
      readers("async function a() { return serialize(await prisma.case.findUniqueOrThrow({ where: { id } })) }"),
    ).toEqual(["a"])
    expect(
      readers("async function a() { const row = await prisma.case.findFirst({ where: { id } }); return serialize(row) }"),
    ).toEqual(["a"])
    expect(
      readers(
        "async function a() { const rows = await prisma.case.findMany({ include: { supplies: true } }); return rows.map((r) => ({ ...r, extra: 1 })) }",
      ),
    ).toEqual(["a"])
    expect(
      readers(
        "async function a() { const [rows, total] = await Promise.all([prisma.case.findMany({ where }), prisma.case.count({ where })]); return { rows: rows.map((r) => ({ ...r })), total } }",
      ),
    ).toEqual(["a"])
    expect(
      readers("async function a() { const row = await prisma.case.findFirst({ where: { id } }); return { ...row } }"),
    ).toEqual(["a"])
    expect(
      readers(
        "async function a() { const rows = await prisma.case.findMany({ where }); return rows.map((r) => ({ id: r.id, spend: Number(r.totalSpend) })) }",
      ),
    ).toEqual([])
    expect(
      readers("async function a() { return prisma.case.findMany({ where, select: { id: true, totalSpend: true } }) }"),
    ).toEqual([])
  })

  it("the stored-reimbursement rule sees an imported select constant, a row handed to a helper or returned in an object, and bracket access", () => {
    const exported = new Set(
      exportedStoredSelectConstants(
        "export const caseRowSelect = { id: true, totalReimbursement: true } satisfies X\nexport const safeSelect = { id: true }\nconst localSelect = { totalReimbursement: true }\n",
      ),
    )
    expect([...exported]).toEqual(["caseRowSelect"])
    const readers = (src: string) => storedReimbursementReaders(src, exported)
    expect(
      readers(
        'import { caseRowSelect } from "@/lib/x"\nasync function a() { return prisma.case.findMany({ select: caseRowSelect }) }\n',
      ),
    ).toEqual(["a"])
    expect(
      readers(
        'import { safeSelect, caseRowSelect as sel } from "@/lib/x"\nasync function a() { return prisma.case.findMany({ select: sel }) }\nasync function b() { return prisma.case.findMany({ select: safeSelect }) }\n',
      ),
    ).toEqual(["a"])
    expect(
      readers(
        'import { safeSelect } from "@/lib/x"\nasync function a() { return prisma.case.findMany({ select: safeSelect }) }\n',
      ),
    ).toEqual([])
    expect(
      readers("async function a() { const rows = await prisma.case.findMany({ where }); return toClientRows(rows) }"),
    ).toEqual(["a"])
    expect(
      readers("async function a() { const row = await prisma.case.findFirst({ where }); return buildDetail(facility, row) }"),
    ).toEqual(["a"])
    expect(
      readers("async function a() { const rows = await prisma.case.findMany({ where }); return { rows, total: rows.length } }"),
    ).toEqual(["a"])
    expect(
      readers("async function a() { const rows = await prisma.case.findMany({ where }); return serialize({ cases: rows }) }"),
    ).toEqual(["a"])
    expect(
      readers('async function a() { const row = await prisma.case.findFirst({ where }); return Number(row["totalReimbursement"]) }'),
    ).toEqual(["a"])
    expect(
      readers("async function a() { const rows = await prisma.case.findMany({ where }); return { total: rows.length } }"),
    ).toEqual([])
    expect(
      readers("async function a() { const rows = await prisma.case.findMany({ where, select: { id: true } }); return { rows } }"),
    ).toEqual([])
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
      "lib/actions/case-costing/payor-mix.ts",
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
    expect(found.unlockedPayorWrites).toEqual([])
    for (const rel of [
      "lib/actions/case-costing/payor-link.ts",
      "lib/actions/facility-payor-contracts.ts",
      "lib/actions/admin/payor-contracts.ts",
      "lib/case-costing/payor-contract-writes.ts",
    ]) {
      expect(readFileSync(join(ROOT, rel), "utf8"), `${rel}`).toMatch(/\blockPayorContractRow\(/)
    }
    const writes = readFileSync(join(ROOT, "lib/case-costing/payor-contract-writes.ts"), "utf8")
    expect(writes).toMatch(/FROM payor_contract WHERE id = \$\{scope\.id\} AND "facilityId" = \$\{scope\.facilityId\} FOR UPDATE/)
  })

  it("the lock rule flags an unlocked update, delete or link in any function", () => {
    const unlocked = (src: string) => {
      const hits: string[] = []
      for (const chunk of topLevelChunks(src)) {
        const locked = chunk.text.search(/\blockPayorContractRow\(/)
        for (const m of chunk.text.matchAll(PAYOR_CONTRACT_WRITE)) {
          if (!(locked >= 0 && locked < (m.index ?? 0))) hits.push(chunk.name)
        }
      }
      return hits
    }
    expect(unlocked("async function a() { await tx.payorContract.update({ where: { id }, data }) }")).toEqual(["a"])
    expect(unlocked("async function a() { await db.payorContract.deleteMany({ where: { id } }) }")).toEqual(["a"])
    expect(unlocked("async function a() { await tx.payorContract.update({ where: { id }, data }); await lockPayorContractRow(tx, { id }) }")).toEqual(["a"])
    expect(
      unlocked(
        "async function a() { await lockPayorContractRow(tx, { id }); await tx.payorContract.update({ where: { id }, data }) }\nasync function b() { await tx.payorContract.delete({ where: { id } }) }",
      ),
    ).toEqual(["b"])
  })

  it("the lock rule sees a link set on create, through a data variable or through a spread", () => {
    const unlocked = (src: string) =>
      topLevelChunks(src).flatMap((c, _i, all) => unlockedCaseLinkWrites(c, all).map(() => c.name))
    expect(
      unlocked("async function a() { await tx.case.update({ where: { id }, data: { payorContractId } }) }"),
    ).toEqual(["a"])
    expect(
      unlocked("async function a() { await tx.case.create({ data: { caseNumber, payorContractId: link.id } }) }"),
    ).toEqual(["a"])
    expect(
      unlocked(
        "async function a() { const rows = input.map((r) => ({ caseNumber: r.n, payorContractId: r.link })); await tx.case.createMany({ data: rows }) }",
      ),
    ).toEqual(["a"])
    expect(
      unlocked("async function a() { const data = { payorContractId: link }; await tx.case.update({ where: { id }, data }) }"),
    ).toEqual(["a"])
    expect(
      unlocked(
        "async function a() { const patch = { payorContractId }; await tx.case.update({ where: { id }, data: { ...patch, notes } }) }",
      ),
    ).toEqual(["a"])
    expect(
      unlocked(
        "async function a() { await lockPayorContractRow(tx, scope); const data = { payorContractId: link }; await tx.case.update({ where: { id }, data }) }",
      ),
    ).toEqual([])
    expect(
      unlocked(
        "async function a() { await tx.case.updateMany({ where: { payorContractId: id }, data: { payorContractId: null, payorLinkSource: null } }) }",
      ),
    ).toEqual([])
    expect(
      unlocked("async function a() { await tx.case.createMany({ data: rows.map((r) => ({ caseNumber: r.n })) }) }"),
    ).toEqual([])
    expect(
      unlocked("async function a() { await tx.case.update({ where: { id }, data: { totalSpend } }) }"),
    ).toEqual([])
  })

  it("the lock rule sees a link built in a helper, connected by relation or set through an upsert", () => {
    const unlocked = (src: string) =>
      topLevelChunks(src).flatMap((c, _i, all) => unlockedCaseLinkWrites(c, all).map(() => c.name))
    expect(
      unlocked(
        "function buildRows(input) { return input.map((r) => ({ caseNumber: r.n, payorContractId: r.link })) }\nasync function a() { const rows = buildRows(input); await tx.case.createMany({ data: rows }) }\n",
      ),
    ).toEqual(["a"])
    expect(
      unlocked(
        "function buildPatch(link) { return { payorContractId: link.id, payorLinkSource } }\nasync function a() { await tx.case.update({ where: { id }, data: buildPatch(link) }) }\n",
      ),
    ).toEqual(["a"])
    expect(
      unlocked(
        "function buildPatch(n) { return { caseNumber: n } }\nasync function a() { await tx.case.update({ where: { id }, data: buildPatch(n) }) }\n",
      ),
    ).toEqual([])
    expect(
      unlocked(
        "async function a() { await tx.case.update({ where: { id }, data: { payorContract: { connect: { id: link } } } }) }",
      ),
    ).toEqual(["a"])
    expect(
      unlocked(
        "async function a() { await tx.case.create({ data: { caseNumber, payorContract: { connect: { id: link } } } }) }",
      ),
    ).toEqual(["a"])
    expect(
      unlocked(
        "async function a() { await tx.case.upsert({ where: { id }, create: { caseNumber, payorContractId: link }, update: { caseNumber } }) }",
      ),
    ).toEqual(["a"])
    expect(
      unlocked(
        "async function a() { await tx.case.upsert({ where: { id }, create: { caseNumber }, update: { payorContractId } }) }",
      ),
    ).toEqual(["a"])
    expect(
      unlocked(
        "async function a() { const create = { caseNumber, payorContractId: link }; await tx.case.upsert({ where: { id }, create, update: { caseNumber } }) }",
      ),
    ).toEqual(["a"])
    expect(
      unlocked(
        "async function a() { await tx.case.upsert({ where: { facilityId_caseNumber: key, payorContractId: old }, create: { caseNumber }, update: { caseNumber } }) }",
      ),
    ).toEqual([])
    expect(
      unlocked(
        "function buildRows(input) { return input.map((r) => ({ caseNumber: r.n, payorContractId: r.link })) }\nasync function a() { await lockPayorContractRow(tx, scope); await tx.case.createMany({ data: buildRows(input) }) }\n",
      ),
    ).toEqual([])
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
      ...Object.keys(STORED_REIMBURSEMENT_READERS).map((k) => k.split("#")[0]!),
    ]) {
      expect(() => statSync(join(ROOT, rel)), `${rel}`).not.toThrow()
    }
  })
})
