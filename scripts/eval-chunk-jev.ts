import { writeFileSync } from "node:fs"
import { generateObject, NoObjectGeneratedError } from "ai"
import { claudeHaiku } from "@/lib/ai/config"
import { MAX_PAGES_PER_CHUNK } from "@/lib/ai/contract-extract-chunked"
import { chunkExtractSchema, mergeExtractedContracts, type ChunkExtractData } from "@/lib/ai/contract-extract-merger"
import type { ContractWarning } from "@/lib/ai/cross-field-warnings"
import {
  compareContractSelection,
  findDates,
  findIds,
  findMoney,
  findOrgNames,
  selectContractFieldsWithJev,
  type JevContractSelection,
} from "@/lib/ai/jev-contract-check"
import { ocrPdfBuffer } from "@/lib/ai/ocr-pdf"
import { extractPdfText } from "@/lib/ai/pdf-text-helper"
import { splitPdfByPages } from "@/lib/ai/pdf-chunker"
import { getActiveContractExtractPrompt } from "@/lib/ai/prompts/contract-extract"
import type { ExtractedContractData } from "@/lib/ai/schemas"
import { buildTextPdf, rasterizeToScannedPdf } from "@/tests/support/upload-fixtures"
import { chunkEvalDocs, type DocTruth, type EvalDoc, type EvalTier, type PageTruth } from "./eval-chunk-jev-docs"

const DRY = process.env.DRY === "1"
const GATE_SIZES = (process.env.GATE_SIZES ?? `${MAX_PAGES_PER_CHUNK},4`).split(",").map(Number)
const THRESHOLDS = (process.env.THRESHOLDS ?? "0.02,0.05,0.1,0.2,0.3,0.5,0.7").split(",").map(Number)
const ESCALATION = process.env.ESCALATION !== "0"
const DOCS_FILTER = process.env.DOCS ? new Set(process.env.DOCS.split(",")) : null
const OUT = process.env.OUT ?? "chunk-jev-eval.json"
const CHUNK_MAX_OUTPUT_TOKENS = 32_000
const JEV_ENDPOINT = "https://api.typesafe.ai/v1/systemone"
const JEV_USD_PER_MTOK_IN = 0.042
const HAIKU_USD_PER_MTOK_IN = 0.1
const HAIKU_USD_PER_MTOK_OUT = 0.5
const CHOICE_CRITERIA_LIMIT = 255

const usage = { jevRequests: 0, jevInputTokens: 0, claudeCalls: 0, claudeInputTokens: 0, claudeOutputTokens: 0, claudeErrors: 0 }

const realFetch = globalThis.fetch
const countingFetch = async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    const res = await realFetch(input, init)
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url
    if (url.startsWith(JEV_ENDPOINT)) {
      usage.jevRequests += 1
      try {
        const body = (await res.clone().json()) as { usage?: { input_tokens?: number } }
        usage.jevInputTokens += body.usage?.input_tokens ?? 0
      } catch {
        usage.jevInputTokens += 0
      }
    }
    return res
}
globalThis.fetch = Object.assign(countingFetch, realFetch) as typeof fetch

type Chunk = {
  doc: string
  index: number
  pageStart: number
  pageEnd: number
  pdf: Uint8Array
  text: string
  hasTextLayer: boolean
  terms: boolean
  facts: boolean
  scope: boolean
  truth: PageTruth
}

type GateAnswer = { terms: number; facts: number }

async function mapLimit<T, R>(items: readonly T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = Array.from({ length: items.length })
  let cursor = 0
  const worker = async () => {
    while (cursor < items.length) {
      const i = cursor++
      out[i] = await fn(items[i]!)
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))
  return out
}

function mergeTruth(parts: PageTruth[]): PageTruth {
  const out: PageTruth = {}
  for (const p of parts) {
    for (const [k, v] of Object.entries(p) as [keyof PageTruth, PageTruth[keyof PageTruth]][]) {
      if (v === undefined) continue
      if (k === "tiers") out.tiers = [...(out.tiers ?? []), ...(v as EvalTier[])]
      else (out as Record<string, unknown>)[k] = v
    }
  }
  return out
}

async function buildChunks(doc: EvalDoc, pdf: Uint8Array, size: number): Promise<Chunk[]> {
  const parts = await splitPdfByPages(pdf, { maxPagesPerChunk: size })
  return Promise.all(
    parts.map(async (part, index) => {
      const pages = doc.pages.slice(part.pageStart - 1, part.pageEnd)
      const layer = await extractPdfText(part.pdf)
      const text = layer.hasTextLayer
        ? layer.text
        : await ocrPdfBuffer(part.pdf, { maxPages: part.pageEnd - part.pageStart + 1, logPrefix: "[eval-chunk-jev]" })
      return {
        doc: doc.name,
        index,
        pageStart: part.pageStart,
        pageEnd: part.pageEnd,
        pdf: part.pdf,
        text,
        hasTextLayer: layer.hasTextLayer,
        terms: pages.some((p) => p.terms),
        facts: pages.some((p) => p.facts),
        scope: pages.some((p) => p.scope === true),
        truth: mergeTruth(pages.flatMap((p) => (p.truth ? [p.truth] : []))),
      }
    }),
  )
}

const GATE_QUESTIONS = {
  terms: {
    type: "noul",
    instructions:
      "Does `chunk` contain commercial contract terms: rebate or incentive terms, tier thresholds or rates, rebate payment timing, prices or a price list, discounts off list, capital equipment value, financing, or purchase commitments?",
    criteria: {
      true: "At least one such term is stated with its specifics somewhere in the pages, even if the rest of the pages are boilerplate.",
      false: "Only general legal terms, definitions, specifications, signatures, or a bare reference to terms that are stated elsewhere.",
    },
  },
  facts: {
    type: "noul",
    instructions:
      "Does `chunk` state this contract's agreement or contract number, its effective, start, end or expiration date, its term length, or its total contract value?",
  },
}

async function askGate(text: string, key: string): Promise<GateAnswer> {
  const res = await fetch(JEV_ENDPOINT, {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ model: "jev-latest", state: { chunk: text }, questions: GATE_QUESTIONS }),
    signal: AbortSignal.timeout(30_000),
  })
  if (!res.ok) throw new Error(`gate HTTP ${res.status} ${(await res.text()).slice(0, 200)}`)
  const { answers } = (await res.json()) as { answers: Record<string, { noul?: number } | undefined> }
  const terms = answers.terms?.noul
  const facts = answers.facts?.noul
  if (typeof terms !== "number" || typeof facts !== "number") throw new Error("gate answer missing")
  return { terms, facts }
}

function dryGate(c: Chunk): GateAnswer {
  return { terms: c.terms ? 0.9 : 0.04, facts: c.facts ? 0.85 : 0.03 }
}

const chunkPrompt = getActiveContractExtractPrompt().prompt

async function extractChunk(c: Chunk, pageCount: number, recheck?: ContractWarning[]): Promise<ChunkExtractData> {
  const useVision = !c.hasTextLayer || c.index === 0
  const source = useVision
    ? { type: "file" as const, data: c.pdf, mediaType: "application/pdf", filename: `${c.doc}.pdf (pages ${c.pageStart}-${c.pageEnd})` }
    : { type: "text" as const, text: `Extracted text layer (pages ${c.pageStart}-${c.pageEnd}):\n\n${c.text}` }
  const ocr = !c.hasTextLayer
    ? [{ type: "text" as const, text: `OCR text (Tesseract, pages ${c.pageStart}-${c.pageEnd}) — use these exact figures for any financing / capital / dollar amounts:\n\n${c.text}` }]
    : []
  const recheckBlock = recheck?.length
    ? [
        {
          type: "text" as const,
          text: `A second automated check of these pages disagreed with a first reading on these fields:\n${recheck.map((w) => `- ${w.message}`).join("\n")}\nRe-read the pages. Correct a field only if these pages support the correction; if the value is not on these pages, return null for it. Return the full extraction for these pages.`,
        },
      ]
    : []
  const request = async () => {
    usage.claudeCalls += 1
    const r = await generateObject({
      model: claudeHaiku,
      schema: chunkExtractSchema,
      maxOutputTokens: CHUNK_MAX_OUTPUT_TOKENS,
      providerOptions: { anthropic: { structuredOutputMode: "jsonTool" as const } },
      messages: [
        {
          role: "user",
          content: [
            { type: "text", text: chunkPrompt, providerOptions: { anthropic: { cacheControl: { type: "ephemeral" as const } } } },
            {
              type: "text",
              text: `This is chunk ${c.pageStart}-${c.pageEnd} of a ${pageCount}-page PDF (${useVision ? "sent as image" : "text layer included"}${ocr.length ? " + OCR text" : ""}). Extract only what's visible in these pages — if header fields (contract name, vendor, type) are not on these pages, return null for them. Per-chunk results are merged downstream.`,
            },
            source,
            ...ocr,
            ...recheckBlock,
          ],
        },
      ],
    })
    usage.claudeInputTokens += r.usage.inputTokens ?? 0
    usage.claudeOutputTokens += r.usage.outputTokens ?? 0
    return r.object as ChunkExtractData
  }
  try {
    return await request()
  } catch (err) {
    if (NoObjectGeneratedError.isInstance(err)) return await request()
    throw err
  }
}

function dryExtract(c: Chunk): ChunkExtractData {
  const t = c.truth
  return {
    contractName: c.index === 0 ? "Agreement" : null,
    vendorName: t.vendor ?? null,
    contractType: null,
    contractNumber: t.contractNumber,
    effectiveDate: t.effectiveDate ?? null,
    expirationDate: t.expirationDate ?? null,
    totalValue: t.totalValue,
    capitalCost: t.capitalCost,
    terms: t.tiers?.length
      ? [
          {
            termName: "Rebate",
            termType: "spend_rebate",
            tiers: t.tiers.map((x, i) => ({ tierNumber: i + 1, spendMin: x.min, rebateType: x.type === "fixed" ? "fixed_rebate" : "percent_of_spend", rebateValue: x.value })),
          },
        ]
      : [],
  } as ChunkExtractData
}

function drySelect(c: Chunk): JevContractSelection {
  const t = c.truth
  const pick = <T>(v: T | undefined) => (v === undefined ? { value: null, confidence: 0.9 } : { value: v, text: String(v), line: String(v), confidence: 0.95 })
  return {
    vendor: pick(t.vendor),
    contractNumber: pick(t.contractNumber),
    contractType: undefined,
    effectiveDate: pick(t.effectiveDate),
    expirationDate: pick(t.expirationDate),
    totalValue: pick(t.totalValue),
    capitalCost: pick(t.capitalCost),
  }
}

type Tierish = { spendMin?: number | null; volumeMin?: number | null; rebateType?: string | null; rebateValue?: number | null }

function tiersOf(x: { terms?: Array<{ tiers?: Tierish[] }> | null }): EvalTier[] {
  return (x.terms ?? [])
    .flatMap((t) => t.tiers ?? [])
    .map((t) => ({
      min: t.spendMin ?? t.volumeMin ?? 0,
      type: /fixed|flat|dollar/i.test(t.rebateType ?? "") ? ("fixed" as const) : ("percent" as const),
      value: t.rebateValue ?? Number.NaN,
    }))
    .sort((a, b) => a.min - b.min)
}

const numEq = (a: number | null | undefined, b: number | null | undefined) => (a == null || b == null ? a == b : Math.abs(a - b) < 0.5)
const norm = (s: string | null | undefined) => (s ?? "").toLowerCase().replace(/[^a-z0-9]/g, "")

function tiersMatch(got: EvalTier[], want: EvalTier[]): boolean {
  const g = got.filter((t, i, all) => !(i === 0 && all.length > want.length && t.value === 0))
  return g.length === want.length && want.every((t, i) => Math.abs(g[i]!.min - t.min) <= 1 && g[i]!.type === t.type && numEq(g[i]!.value, t.value))
}

const SCALAR_FIELDS = ["contractNumber", "effectiveDate", "expirationDate", "totalValue", "capitalCost"] as const
type ScalarField = (typeof SCALAR_FIELDS)[number]

type FieldGrade = { field: string; expected: boolean; ok: boolean; spurious: boolean }

function scalarEq(field: ScalarField, got: unknown, want: unknown): boolean {
  if (field === "totalValue" || field === "capitalCost") return numEq(got as number | null | undefined, want as number)
  if (field === "contractNumber") return norm(got as string) === norm(want as string)
  return (got ?? null) === want
}

function gradeChunk(c: Chunk, x: ChunkExtractData): FieldGrade[] {
  const out: FieldGrade[] = []
  for (const f of SCALAR_FIELDS) {
    const want = c.truth[f]
    const got = x[f]
    if (want !== undefined) out.push({ field: f, expected: true, ok: scalarEq(f, got, want), spurious: false })
    else {
      const present = got !== null && got !== undefined && got !== ""
      out.push({ field: f, expected: false, ok: !present, spurious: present })
    }
  }
  const wantTiers = c.truth.tiers ?? []
  const gotTiers = tiersOf(x)
  if (wantTiers.length) out.push({ field: "tiers", expected: true, ok: tiersMatch(gotTiers, wantTiers), spurious: false })
  else out.push({ field: "tiers", expected: false, ok: gotTiers.length === 0, spurious: gotTiers.length > 0 })
  return out
}

function gradeDoc(truth: DocTruth, x: ExtractedContractData): Record<string, boolean> {
  return {
    vendor: norm(x.vendorName).includes(norm(truth.vendor)),
    contractNumber: norm(x.contractNumber) === norm(truth.contractNumber),
    effectiveDate: (x.effectiveDate ?? null) === truth.effectiveDate,
    expirationDate: (x.expirationDate ?? null) === truth.expirationDate,
    totalValue: numEq(x.totalValue, truth.totalValue ?? null),
    capitalCost: numEq(x.capitalCost, truth.capitalCost ?? null),
    tiers: tiersMatch(tiersOf(x), truth.tiers),
  }
}

function chunkClaimsTerms(x: ChunkExtractData): boolean {
  return (x.terms ?? []).length > 0 || x.capitalCost != null
}

function candidateCounts(text: string) {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
  return { orgs: findOrgNames(lines).length, ids: findIds(lines).length, dates: findDates(lines).length, money: findMoney(lines).length }
}

function chunkCheck(x: ChunkExtractData, sel: JevContractSelection): ContractWarning[] {
  const normalized = mergeExtractedContracts([x])
  return compareContractSelection(normalized, { ...sel, contractType: undefined })
}

type Corruption = { field: ScalarField; apply: (x: ChunkExtractData) => ChunkExtractData }

const CORRUPTIONS: Corruption[] = [
  { field: "contractNumber", apply: (x) => ({ ...x, contractNumber: undefined }) },
  { field: "effectiveDate", apply: (x) => ({ ...x, effectiveDate: "2025-09-09" }) },
  { field: "expirationDate", apply: (x) => ({ ...x, expirationDate: "2031-01-15" }) },
  { field: "totalValue", apply: (x) => ({ ...x, totalValue: 123_456 }) },
  { field: "capitalCost", apply: (x) => ({ ...x, capitalCost: 99_999 }) },
]

const pct = (n: number, d: number) => (d ? `${((100 * n) / d).toFixed(1)}%` : "n/a")

async function main() {
  const key = process.env.TYPESAFE_API_KEY?.trim()
  if (!DRY && !key) {
    throw new Error(
      "TYPESAFE_API_KEY is empty. Bun does not override a variable that is already exported, so an empty `export TYPESAFE_API_KEY=` in the shell masks the value in .env; run with `env -u TYPESAFE_API_KEY`. DRY=1 runs without network.",
    )
  }
  if (!DRY && ESCALATION && !process.env.ANTHROPIC_API_KEY) throw new Error("ANTHROPIC_API_KEY is not set")

  const docs = chunkEvalDocs().filter((d) => !DOCS_FILTER || DOCS_FILTER.has(d.name))
  const pdfs = new Map<string, Uint8Array>()
  for (const d of docs) {
    const text = await buildTextPdf(d.pages.map((p) => p.lines))
    pdfs.set(d.name, d.scanned ? await rasterizeToScannedPdf(text) : text)
  }

  const chunksBySize = new Map<number, Chunk[]>()
  for (const size of new Set([...GATE_SIZES, MAX_PAGES_PER_CHUNK])) {
    const all: Chunk[] = []
    for (const d of docs) all.push(...(await buildChunks(d, pdfs.get(d.name)!, size)))
    chunksBySize.set(size, all)
    console.log(`size ${size}: ${all.length} chunks (${all.filter((c) => c.terms).length} with terms, ${all.filter((c) => c.facts).length} with facts, ${all.filter((c) => c.scope).length} with covered products, ${all.filter((c) => c.index > 0 && !c.terms && !c.facts && !c.scope).length} skippable)`)
  }

  const prodChunks = chunksBySize.get(MAX_PAGES_PER_CHUNK)!
  for (const c of prodChunks) {
    const n = candidateCounts(c.text)
    if (Math.max(n.orgs, n.ids, n.dates, n.money) + 1 > CHOICE_CRITERIA_LIMIT) {
      console.log(`  candidate overflow ${c.doc} p${c.pageStart}-${c.pageEnd}: ${JSON.stringify(n)}`)
    }
  }

  for (const d of docs) {
    const n = candidateCounts(prodChunks.filter((c) => c.doc === d.name).map((c) => c.text).join("\n"))
    if (Math.max(n.orgs, n.ids, n.dates, n.money) + 1 > CHOICE_CRITERIA_LIMIT) {
      console.log(`  whole-document candidate overflow ${d.name}: ${JSON.stringify(n)}`)
    }
  }

  const gate = new Map<Chunk, GateAnswer>()
  const gateErrors: string[] = []
  for (const size of GATE_SIZES) {
    const chunks = chunksBySize.get(size)!
    await mapLimit(chunks, 4, async (c) => {
      try {
        gate.set(c, DRY ? dryGate(c) : await askGate(c.text, key!))
      } catch (err) {
        gateErrors.push(`${c.doc} p${c.pageStart}-${c.pageEnd}: ${err instanceof Error ? err.message : String(err)}`)
      }
    })
  }

  const gateReport: Record<string, unknown>[] = []
  for (const size of GATE_SIZES) {
    const chunks = chunksBySize.get(size)!.filter((c) => gate.has(c))
    const candidates = chunks.filter((c) => c.index > 0)
    console.log(`\n=== chunk gate @ ${size} pages: ${chunks.length} chunks, ${candidates.length} skippable-position (first chunk always sent)`)
    for (const c of chunks) {
      const g = gate.get(c)!
      console.log(`  ${c.doc.padEnd(18)} p${String(c.pageStart).padStart(2)}-${String(c.pageEnd).padEnd(2)} truth[T=${c.terms ? 1 : 0} F=${c.facts ? 1 : 0} S=${c.scope ? 1 : 0}] jev[T=${g.terms.toFixed(3)} F=${g.facts.toFixed(3)}]`)
    }
    for (const t of THRESHOLDS) {
      const termsOnly = { tp: 0, fn: 0, fp: 0, tn: 0 }
      const combined = { tp: 0, fn: 0, fp: 0, tn: 0, skipped: 0 }
      const dropped: string[] = []
      for (const c of chunks) {
        const g = gate.get(c)!
        const sayTerms = g.terms >= t
        if (c.terms && sayTerms) termsOnly.tp += 1
        else if (c.terms) termsOnly.fn += 1
        else if (sayTerms) termsOnly.fp += 1
        else termsOnly.tn += 1
        if (c.index === 0) continue
        const keep = g.terms >= t || g.facts >= t
        const needed = c.terms || c.facts || c.scope
        if (needed && keep) combined.tp += 1
        else if (needed) {
          combined.fn += 1
          dropped.push(`${c.doc} p${c.pageStart}-${c.pageEnd}`)
        } else if (keep) combined.fp += 1
        else combined.tn += 1
        if (!keep) combined.skipped += 1
      }
      const row = {
        size,
        threshold: t,
        termsRecall: pct(termsOnly.tp, termsOnly.tp + termsOnly.fn),
        termsPrecision: pct(termsOnly.tp, termsOnly.tp + termsOnly.fp),
        gateRecall: pct(combined.tp, combined.tp + combined.fn),
        gatePrecision: pct(combined.tp, combined.tp + combined.fp),
        skippableCaught: pct(combined.tn, combined.tn + combined.fp),
        claudeCallsSaved: pct(combined.skipped, chunks.length),
        dropped,
      }
      gateReport.push(row)
      console.log(
        `  t=${t.toFixed(2)} terms-noul recall=${row.termsRecall} precision=${row.termsPrecision} | gate(terms|facts, non-first) recall=${row.gateRecall} precision=${row.gatePrecision} skippable-caught=${row.skippableCaught} claude-calls-saved=${row.claudeCallsSaved}${dropped.length ? ` DROPPED ${dropped.join(", ")}` : ""}`,
      )
    }
  }
  for (const e of gateErrors) console.log(`  gate error: ${e}`)
  if (!DRY && gate.size === 0) {
    throw new Error(
      `every gate call failed (${gateErrors.length}); stopping before any Claude call. Check TYPESAFE_API_KEY: an empty exported shell value masks .env.`,
    )
  }

  if (!ESCALATION) return finish({ gateReport, gateErrors })

  const pageCounts = new Map(docs.map((d) => [d.name, d.pages.length]))
  const extracted = new Map<Chunk, ChunkExtractData>()
  const extractErrors: string[] = []
  await mapLimit(prodChunks, 5, async (c) => {
    try {
      extracted.set(c, DRY ? dryExtract(c) : await extractChunk(c, pageCounts.get(c.doc)!))
    } catch (err) {
      usage.claudeErrors += 1
      extractErrors.push(`${c.doc} p${c.pageStart}-${c.pageEnd}: ${err instanceof Error ? err.message.slice(0, 200) : String(err)}`)
    }
  })

  console.log(`\n=== ground-truth cross-check @ ${MAX_PAGES_PER_CHUNK} pages: fixture labels vs Claude chunk output`)
  let agree = 0
  for (const c of prodChunks) {
    const x = extracted.get(c)
    if (!x) continue
    const claude = chunkClaimsTerms(x)
    if (claude === c.terms) agree += 1
    else console.log(`  disagree ${c.doc} p${c.pageStart}-${c.pageEnd}: label terms=${c.terms} claude found terms=${claude} (${(x.terms ?? []).map((t) => t.termName).join("; ")})`)
  }
  console.log(`  agreement ${agree}/${extracted.size}`)

  const selections = new Map<Chunk, JevContractSelection>()
  const selectErrors: string[] = []
  await mapLimit(prodChunks, 4, async (c) => {
    try {
      selections.set(c, DRY ? drySelect(c) : await selectContractFieldsWithJev(c.text, key!))
    } catch (err) {
      selectErrors.push(`${c.doc} p${c.pageStart}-${c.pageEnd}: ${err instanceof Error ? err.message.slice(0, 200) : String(err)}`)
    }
  })

  console.log(`\n=== per-chunk check @ ${MAX_PAGES_PER_CHUNK} pages`)
  const flagged: { c: Chunk; warnings: ContractWarning[] }[] = []
  for (const c of prodChunks) {
    const x = extracted.get(c)
    const sel = selections.get(c)
    if (!x || !sel) continue
    const warnings = chunkCheck(x, sel)
    const wrong = gradeChunk(c, x).filter((g) => !g.ok).map((g) => g.field)
    console.log(`  ${c.doc.padEnd(18)} p${c.pageStart}-${c.pageEnd} wrong=[${wrong.join(",")}] flagged=[${warnings.map((w) => w.path[0]).join(",")}]`)
    if (warnings.length) flagged.push({ c, warnings })
  }
  const checked = prodChunks.filter((c) => extracted.has(c) && selections.has(c)).length
  console.log(`  would re-ask Claude on ${flagged.length}/${checked} chunks (${pct(flagged.length, checked)})`)

  const planted: Record<string, [number, number]> = {}
  for (const c of prodChunks) {
    const x = extracted.get(c)
    const sel = selections.get(c)
    if (!x || !sel) continue
    for (const k of CORRUPTIONS) {
      if (c.truth[k.field] === undefined) continue
      const hit = chunkCheck(k.apply(x), sel).some((w) => w.path[0] === k.field)
      planted[k.field] ??= [0, 0]
      planted[k.field]![1] += 1
      if (hit) planted[k.field]![0] += 1
    }
  }
  console.log("  planted errors caught (chunks whose pages state the field):")
  for (const [f, [hit, total]] of Object.entries(planted)) console.log(`    ${f.padEnd(16)} ${hit}/${total}`)

  const reasked = new Map<Chunk, ChunkExtractData>()
  await mapLimit(flagged, 5, async ({ c, warnings }) => {
    if (DRY) return
    try {
      reasked.set(c, await extractChunk(c, pageCounts.get(c.doc)!, warnings))
    } catch (err) {
      usage.claudeErrors += 1
      extractErrors.push(`re-ask ${c.doc} p${c.pageStart}-${c.pageEnd}: ${err instanceof Error ? err.message.slice(0, 200) : String(err)}`)
    }
  })

  const outcome = { fixed: 0, broke: 0, stillWrong: 0, stillRight: 0, changedFields: 0, flaggedFields: 0 }
  for (const { c, warnings } of flagged) {
    const before = extracted.get(c)!
    const after = reasked.get(c)
    if (!after) continue
    const gb = gradeChunk(c, before)
    const ga = gradeChunk(c, after)
    for (const w of warnings) {
      const f = String(w.path[0] === "vendorName" ? "vendor" : w.path[0])
      outcome.flaggedFields += 1
      const b = gb.find((g) => g.field === f)
      const a = ga.find((g) => g.field === f)
      const changed = JSON.stringify((before as Record<string, unknown>)[w.path[0]!]) !== JSON.stringify((after as Record<string, unknown>)[w.path[0]!])
      if (changed) outcome.changedFields += 1
      if (!b || !a) continue
      if (!b.ok && a.ok) outcome.fixed += 1
      else if (b.ok && !a.ok) outcome.broke += 1
      else if (!a.ok) outcome.stillWrong += 1
      else outcome.stillRight += 1
    }
    const otherBroke = ga.filter((g) => !g.ok && gb.find((h) => h.field === g.field)?.ok && !warnings.some((w) => w.path[0] === g.field)).map((g) => g.field)
    console.log(`  re-ask ${c.doc} p${c.pageStart}-${c.pageEnd}: before wrong=[${gb.filter((g) => !g.ok).map((g) => g.field)}] after wrong=[${ga.filter((g) => !g.ok).map((g) => g.field)}]${otherBroke.length ? ` collateral=[${otherBroke}]` : ""}`)
  }
  console.log(`  flagged fields ${outcome.flaggedFields}: changed=${outcome.changedFields} fixed=${outcome.fixed} broke=${outcome.broke} still-wrong=${outcome.stillWrong} still-right(false alarm)=${outcome.stillRight}`)

  console.log(`\n=== merged document accuracy @ ${MAX_PAGES_PER_CHUNK} pages`)
  const chosen = THRESHOLDS.filter((t) => t <= 0.2)
  const docScores: Record<string, Record<string, number>> = {}
  const tally = (label: string, g: Record<string, boolean>) => {
    docScores[label] ??= { ok: 0, total: 0 }
    for (const v of Object.values(g)) {
      docScores[label]!.total += 1
      if (v) docScores[label]!.ok += 1
    }
  }
  for (const d of docs) {
    const cs = prodChunks.filter((c) => c.doc === d.name && extracted.has(c))
    if (!cs.length) continue
    const base = gradeDoc(d.truth, mergeExtractedContracts(cs.map((c) => extracted.get(c)!)))
    tally("baseline", base)
    const esc = gradeDoc(d.truth, mergeExtractedContracts(cs.map((c) => reasked.get(c) ?? extracted.get(c)!)))
    tally("with re-ask", esc)
    const line = [`  ${d.name.padEnd(18)} baseline misses=[${Object.keys(base).filter((k) => !base[k])}] re-ask misses=[${Object.keys(esc).filter((k) => !esc[k])}]`]
    for (const t of chosen) {
      const kept = cs.filter((c) => {
        const g = gate.get(c)
        return c.index === 0 || !g || g.terms >= t || g.facts >= t
      })
      const gated = gradeDoc(d.truth, mergeExtractedContracts(kept.map((c) => extracted.get(c)!)))
      tally(`gated t=${t}`, gated)
      line.push(`t=${t} kept ${kept.length}/${cs.length} misses=[${Object.keys(gated).filter((k) => !gated[k])}]`)
    }
    console.log(line.join(" | "))
  }
  for (const [label, s] of Object.entries(docScores)) console.log(`  ${label.padEnd(14)} ${s.ok}/${s.total} fields correct`)

  for (const e of [...extractErrors, ...selectErrors]) console.log(`  error: ${e}`)
  finish({
    gateReport,
    gateErrors,
    extractErrors,
    selectErrors,
    flagged: flagged.map(({ c, warnings }) => ({ chunk: `${c.doc} p${c.pageStart}-${c.pageEnd}`, warnings: warnings.map((w) => w.message) })),
    escalation: outcome,
    planted,
    docScores,
    samples: Object.fromEntries(prodChunks.map((c) => [`${c.doc} p${c.pageStart}-${c.pageEnd}`, { extracted: extracted.get(c), reasked: reasked.get(c), gate: gate.get(c) }])),
  })
}

function finish(result: Record<string, unknown>) {
  const jevUsd = (usage.jevInputTokens / 1e6) * JEV_USD_PER_MTOK_IN
  const claudeUsd = (usage.claudeInputTokens / 1e6) * HAIKU_USD_PER_MTOK_IN + (usage.claudeOutputTokens / 1e6) * HAIKU_USD_PER_MTOK_OUT
  console.log(
    `\nusage: jev requests=${usage.jevRequests} input_tokens=${usage.jevInputTokens} (~$${jevUsd.toFixed(4)}) | claude calls=${usage.claudeCalls} in=${usage.claudeInputTokens} out=${usage.claudeOutputTokens} errors=${usage.claudeErrors} (~$${claudeUsd.toFixed(4)})`,
  )
  writeFileSync(OUT, JSON.stringify({ dry: DRY, usage, ...result }, null, 2))
}

main().then(
  () => process.exit(0),
  (err) => {
    console.error("[eval-chunk-jev]", err)
    process.exit(1)
  },
)
