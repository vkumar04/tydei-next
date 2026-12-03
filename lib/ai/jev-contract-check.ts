import { isRequestAborted } from "@/lib/ai/abort"
import { JEV_MODEL } from "@/lib/ai/jev-model"
import { ocrPdfBuffer } from "@/lib/ai/ocr-pdf"
import type { ContractWarning } from "@/lib/ai/cross-field-warnings"
import type { ExtractedContractData } from "@/lib/ai/schemas"

const ENDPOINT = "https://api.typesafe.ai/v1/systemone"
const NONE = "none"
const MIN_CONFIDENCE = 0.7
const MIN_MONEY_CONFIDENCE = 0.85
const MIN_CAPPED_CONFIDENCE = 0.95
const MAX_OCR_PAGES = 10

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"]

type Candidate<T> = { id: string; text: string; line: string; value: T }

const pad = (n: number) => String(n).padStart(2, "0")

function iso(y: number, m: number, d: number): string | null {
  if (m < 1 || m > 12 || d < 1 || d > 31) return null
  return `${y}-${pad(m)}-${pad(d)}`
}

export function findDates(lines: string[]): Candidate<string>[] {
  const out: Candidate<string>[] = []
  const monthRe = MONTHS.join("|")
  const patterns: [RegExp, (m: RegExpExecArray) => string | null][] = [
    [new RegExp(`\\b(${monthRe})\\s+(\\d{1,2}),?\\s+(\\d{4})`, "gi"), (m) => iso(+m[3], MONTHS.indexOf(m[1].toLowerCase()) + 1, +m[2])],
    [new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+day\\s+of\\s+(${monthRe}),?\\s+(\\d{4})`, "gi"), (m) => iso(+m[3], MONTHS.indexOf(m[2].toLowerCase()) + 1, +m[1])],
    [/\b(\d{1,2})\/(\d{1,2})\/(\d{4})\b/g, (m) => iso(+m[3], +m[1], +m[2])],
    [/\b(\d{4})-(\d{2})-(\d{2})\b/g, (m) => iso(+m[1], +m[2], +m[3])],
  ]
  for (const line of lines) {
    for (const [re, toIso] of patterns) {
      re.lastIndex = 0
      for (let m = re.exec(line); m; m = re.exec(line)) {
        const value = toIso(m)
        if (value) out.push({ id: `d${out.length}`, text: m[0], line, value })
      }
    }
  }
  return out
}

export function findMoney(lines: string[]): Candidate<number>[] {
  const out: Candidate<number>[] = []
  for (const line of lines) {
    for (const m of line.matchAll(/\$\s?([\d,]+(?:\.\d+)?)\s*(million|mm|m|k|thousand)?\b/gi)) {
      const base = Number(m[1].replace(/,/g, ""))
      if (!Number.isFinite(base)) continue
      const unit = (m[2] ?? "").toLowerCase()
      const value = unit === "million" || unit === "mm" || unit === "m" ? base * 1_000_000 : unit === "k" || unit === "thousand" ? base * 1_000 : base
      out.push({ id: `m${out.length}`, text: m[0].trim(), line, value })
    }
  }
  return out
}

export function findIds(lines: string[]): Candidate<string>[] {
  const out: Candidate<string>[] = []
  const seen = new Set<string>()
  for (const line of lines) {
    for (const m of line.matchAll(/\b[A-Z][A-Z0-9]*(?:-[A-Z0-9]+)+\b/g)) {
      if (!/\d/.test(m[0]) || seen.has(m[0])) continue
      seen.add(m[0])
      out.push({ id: `i${out.length}`, text: m[0], line, value: m[0] })
    }
  }
  return out
}

export function findOrgNames(lines: string[]): Candidate<string>[] {
  const out: Candidate<string>[] = []
  const seen = new Set<string>()
  const re = /[A-Z][\w.'&-]*(?:(?:\s|,\s)(?:&|and|of|Inc\.?|LLC|[A-Z][\w.'&-]*))*/g
  for (const line of lines) {
    for (const m of line.matchAll(re)) {
      const text = m[0].replace(/[,.]$/, "").trim()
      if (text.length < 2 || seen.has(text)) continue
      seen.add(text)
      out.push({ id: `o${out.length}`, text, line, value: text })
    }
  }
  return out
}

const JEV_REQUEST_TOKEN_LIMIT = 64_000
const JEV_QUESTION_TOKEN_LIMIT = 32_000
const TYPICAL_CHARS_PER_TOKEN = 4
const WORST_CHARS_PER_TOKEN = 2.5
export const MAX_STATE_CHARS = 50_000
const CANDIDATE_QUESTION_COUNT = 6
const SHARE_OF_REQUEST_FOR_CRITERIA = 0.5
const QUESTION_OVERHEAD_CHARS = 1_500
export const MAX_QUOTED_LINE_CHARS = 120
const CRITERION_CONTEXT_CHARS = 50
const MAX_QUOTED_VALUE_CHARS = 60

export const CRITERIA_CHAR_POOL = Math.floor(
  (JEV_REQUEST_TOKEN_LIMIT * TYPICAL_CHARS_PER_TOKEN - MAX_STATE_CHARS) * SHARE_OF_REQUEST_FOR_CRITERIA,
)

export const MAX_CRITERIA_CHARS_PER_QUESTION =
  JEV_QUESTION_TOKEN_LIMIT * WORST_CHARS_PER_TOKEN - MAX_STATE_CHARS - QUESTION_OVERHEAD_CHARS

export const BASE_CRITERIA_CHARS_PER_QUESTION = Math.min(
  Math.floor(CRITERIA_CHAR_POOL / CANDIDATE_QUESTION_COUNT),
  MAX_CRITERIA_CHARS_PER_QUESTION,
)

const JEV_CHOICE_CRITERIA_LIMIT = 255

export const MAX_CHOICE_CANDIDATES = JEV_CHOICE_CRITERIA_LIMIT - 1

const TABLE_ROW =
  /^\s*(?:item\s*(?:#|no\.?)\s*:?\s*)?([A-Z0-9]+(?:-[A-Z0-9]+)+)\b(.*?)\s(?:\$\s?[\d,]+(?:\.\d+)?|[\d,]*\d\.\d{2})(?:\s+(?:[A-Z]{1,4}|\/\s?[A-Z]{1,4}))?\s*$/i

const LABEL_AFTER_ID = /^\s+[A-Za-z][A-Za-z&/'-]*(?:\s+[A-Za-z][A-Za-z&/'-]*){0,4}\s*:/

export function isTableRow(line: string): boolean {
  const m = TABLE_ROW.exec(line)
  if (!m) return false
  if (!/\d/.test(m[1]!)) return false
  return !LABEL_AFTER_ID.test(m[2]!)
}

function candidateRank(line: string, relevant: RegExp): number {
  const table = isTableRow(line)
  const hit = relevant.test(line)
  if (!table) return hit ? 0 : 1
  return hit ? 2 : 3
}

export function sourceWindow(text: string, line: string): string {
  if (line.length <= MAX_QUOTED_LINE_CHARS) return line
  const at = line.indexOf(text)
  if (at < 0) return `${line.slice(0, MAX_QUOTED_LINE_CHARS)}…`
  const from = Math.max(0, at - CRITERION_CONTEXT_CHARS)
  const to = Math.min(line.length, at + text.length + CRITERION_CONTEXT_CHARS)
  return `${from > 0 ? "…" : ""}${line.slice(from, to)}${to < line.length ? "…" : ""}`
}

function criterionText<T>(c: Candidate<T>): string {
  const value = c.line.length <= MAX_QUOTED_LINE_CHARS ? c.text : c.text.slice(0, MAX_QUOTED_VALUE_CHARS)
  return `"${value}" in the line: "${sourceWindow(c.text, c.line)}"`
}

function criterionChars<T>(c: Candidate<T>): number {
  return JSON.stringify(criterionText(c)).length + c.id.length + 4
}

export function criteriaChars<T>(candidates: Candidate<T>[]): number {
  return candidates.reduce((n, c) => n + criterionChars(c), 0)
}

export type CriteriaNeed = { chars: number; questions: number }

export function poolCriteriaBudgets<K extends string>(needs: Record<K, CriteriaNeed>): Record<K, number> {
  const fields = Object.keys(needs) as K[]
  const demand = (k: K) => Math.min(needs[k].chars, MAX_CRITERIA_CHARS_PER_QUESTION)
  const budgets = {} as Record<K, number>
  let open = fields.filter((k) => needs[k].questions > 0)
  for (const k of fields) budgets[k] = 0
  let remaining = CRITERIA_CHAR_POOL
  while (open.length > 0) {
    const share = Math.floor(remaining / open.reduce((n, k) => n + needs[k].questions, 0))
    const fits = open.filter((k) => demand(k) <= share)
    if (fits.length === 0) {
      for (const k of open) budgets[k] = Math.min(share, MAX_CRITERIA_CHARS_PER_QUESTION)
      break
    }
    for (const k of fits) {
      budgets[k] = demand(k)
      remaining -= demand(k) * needs[k].questions
    }
    open = open.filter((k) => !fits.includes(k))
  }
  return budgets
}

export type CappedCandidates<T> = { kept: Candidate<T>[]; dropped: number }

export function capCandidates<T>(
  candidates: Candidate<T>[],
  relevant: RegExp,
  budgetChars: number = BASE_CRITERIA_CHARS_PER_QUESTION,
): CappedCandidates<T> {
  const budget = Math.min(budgetChars, MAX_CRITERIA_CHARS_PER_QUESTION)
  if (candidates.length <= MAX_CHOICE_CANDIDATES && criteriaChars(candidates) <= budget) return { kept: candidates, dropped: 0 }
  const tiers = new Map<number, { c: Candidate<T>; i: number }[]>()
  candidates.forEach((c, i) => {
    const rank = candidateRank(c.line, relevant)
    tiers.set(rank, [...(tiers.get(rank) ?? []), { c, i }])
  })
  const chosen: { c: Candidate<T>; i: number }[] = []
  let chars = 0
  const take = (x: { c: Candidate<T>; i: number }) => {
    const size = criterionChars(x.c)
    if (chosen.length >= MAX_CHOICE_CANDIDATES || chars + size > budget) return
    chosen.push(x)
    chars += size
  }
  for (const rank of [...tiers.keys()].sort((a, b) => a - b)) {
    const tier = tiers.get(rank)!
    let head = 0
    let tail = tier.length - 1
    while (head <= tail) {
      take(tier[head]!)
      head += 1
      if (head > tail) break
      take(tier[tail]!)
      tail -= 1
    }
  }
  chosen.sort((a, b) => a.i - b.i)
  return { kept: chosen.map((x) => x.c), dropped: candidates.length - chosen.length }
}

const RELEVANT = {
  vendor: /\b(inc\.?|llc|corp\.?|corporation|company|ltd|supplier|vendor|seller|manufacturer|distributor|between)(?![a-z])/i,
  contractNumber: /\b(agreement|contract|reference|ref)\b/i,
  dates: /\b(effective|commenc\w*|start\w*|begin\w*|expir\w*|ends?|term|through|until)\b/i,
  totalValue: /\b(total|aggregate|commit\w*|estimated|contract value|over the term)\b/i,
  capitalCost: /\b(purchase price|capital|equipment|valued|financ\w*)\b/i,
}

function choiceOver<T>(question: string, candidates: Candidate<T>[], noneMeaning: string) {
  const criteria: Record<string, string> = {}
  for (const c of candidates) criteria[c.id] = criterionText(c)
  criteria[NONE] = noneMeaning
  return { type: "choice", instructions: question, criteria }
}

const CONTRACT_TYPES: Record<string, string> = {
  usage: "Spend- or volume-based rebate tiers, and no financed or contributed capital equipment.",
  tie_in: "Capital equipment is financed, placed, or contributed and tied to consumable purchase commitments, even if there are also rebate tiers.",
  capital: "A straight equipment purchase with a payment schedule and no consumable rebate tiers.",
  pricing_only: "Purely a price list with no rebates or performance terms.",
  grouped: "A GPO or multi-vendor group purchasing agreement.",
  service: "A service-level, maintenance, or consulting agreement.",
}

const TYPE_LABELS: Record<string, string> = {
  usage: "usage (rebate tiers)",
  tie_in: "tie-in (capital tied to purchases)",
  capital: "capital purchase",
  pricing_only: "pricing only",
  grouped: "grouped / GPO",
  service: "service",
}

type ChoiceAnswer = { choice: string; confidence: number }

type Pick<T> = { value: T; text: string; line: string; confidence: number } | { value: null; confidence: number } | undefined

type CappedField = "vendor" | "contractNumber" | "dates" | "totalValue" | "capitalCost"

export type JevContractSelection = {
  vendor: Pick<string>
  contractNumber: Pick<string>
  contractType: { value: string; confidence: number } | undefined
  effectiveDate: Pick<string>
  expirationDate: Pick<string>
  totalValue: Pick<number>
  capitalCost: Pick<number>
  dropped?: Partial<Record<CappedField, number>>
  usage?: { inputTokens: number | null; requestChars: number }
}

export class JevRequestError extends Error {
  constructor(
    readonly status: number,
    readonly candidateCounts: Record<CappedField, number>,
    readonly stateChars: number,
  ) {
    super(`TypeSafe contract check failed: HTTP ${status}`)
    this.name = "JevRequestError"
  }
}

export async function selectContractFieldsWithJev(text: string, apiKey: string, signal?: AbortSignal): Promise<JevContractSelection> {
  const state = text.length > MAX_STATE_CHARS ? text.slice(0, MAX_STATE_CHARS) : text
  const lines = state.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
  const allDates = findDates(lines)
  const allMoney = findMoney(lines)
  const allIds = findIds(lines)
  const allOrgs = findOrgNames(lines)
  const moneyChars = criteriaChars(allMoney)
  const budgets = poolCriteriaBudgets<CappedField>({
    vendor: { chars: criteriaChars(allOrgs), questions: 1 },
    contractNumber: { chars: criteriaChars(allIds), questions: 1 },
    dates: { chars: criteriaChars(allDates), questions: 2 },
    totalValue: { chars: moneyChars, questions: 1 },
    capitalCost: { chars: moneyChars, questions: 1 },
  })
  const dates = capCandidates(allDates, RELEVANT.dates, budgets.dates)
  const totalMoney = capCandidates(allMoney, RELEVANT.totalValue, budgets.totalValue)
  const capitalMoney = capCandidates(allMoney, RELEVANT.capitalCost, budgets.capitalCost)
  const ids = capCandidates(allIds, RELEVANT.contractNumber, budgets.contractNumber)
  const orgs = capCandidates(allOrgs, RELEVANT.vendor, budgets.vendor)
  const candidateCounts = { vendor: allOrgs.length, contractNumber: allIds.length, dates: allDates.length, totalValue: allMoney.length, capitalCost: allMoney.length }
  const dropped: Partial<Record<CappedField, number>> = {}
  for (const [field, capped] of [["vendor", orgs], ["contractNumber", ids], ["dates", dates], ["totalValue", totalMoney], ["capitalCost", capitalMoney]] as const) {
    if (capped.dropped > 0) dropped[field] = capped.dropped
  }

  const questions = {
    vendor: choiceOver("Which name is the vendor, supplier, seller, or manufacturer that is party to this contract? Not the facility, hospital, or buyer.", orgs.kept, "No vendor is named."),
    contractNumber: choiceOver("Which identifier is this contract's own agreement, contract, or reference number? Not a product, item, or catalog number.", ids.kept, "The contract has no agreement or reference number."),
    contractType: { type: "choice", instructions: "What type of contract is `document`?", criteria: CONTRACT_TYPES },
    effectiveDate: choiceOver("Which date is when this contract takes effect or its term starts?", dates.kept, "No effective or start date is stated."),
    expirationDate: choiceOver("Which date is when this contract's term ends or expires? Pick none if the contract is evergreen or continues until terminated.", dates.kept, "No end date: evergreen, auto-renewing, or continues until terminated."),
    totalValue: choiceOver("Which amount is the total committed or expected contract value over the whole term? Not a rebate threshold, tier breakpoint, rebate amount, unit price, or equipment price.", totalMoney.kept, "No total contract value is stated."),
    capitalCost: choiceOver("Which amount is the purchase price or cost of capital equipment? Not a down payment, rebate, or total contract value.", capitalMoney.kept, "No capital equipment cost is stated."),
  }

  const requestBody = JSON.stringify({ model: JEV_MODEL, state: { document: state }, questions })
  const res = await fetch(ENDPOINT, {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: requestBody,
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(30_000)]) : AbortSignal.timeout(30_000),
  })
  if (!res.ok) {
    await res.body?.cancel()
    throw new JevRequestError(res.status, candidateCounts, state.length)
  }
  const { answers, usage } = (await res.json()) as {
    answers: Record<string, ChoiceAnswer | undefined>
    usage?: { input_tokens?: unknown }
  }

  const pick = <T>(key: keyof typeof questions, candidates: Candidate<T>[]): Pick<T> => {
    const a = answers[key]
    if (!a) return undefined
    if (a.choice === NONE) return { value: null, confidence: a.confidence }
    const c = candidates.find((x) => x.id === a.choice)
    return c ? { value: c.value, text: c.text, line: c.line, confidence: a.confidence } : undefined
  }
  const type = answers.contractType
  return {
    vendor: pick("vendor", orgs.kept),
    contractNumber: pick("contractNumber", ids.kept),
    contractType: type && type.choice in CONTRACT_TYPES ? { value: type.choice, confidence: type.confidence } : undefined,
    effectiveDate: pick("effectiveDate", dates.kept),
    expirationDate: pick("expirationDate", dates.kept),
    totalValue: pick("totalValue", totalMoney.kept),
    capitalCost: pick("capitalCost", capitalMoney.kept),
    ...(Object.keys(dropped).length
      ? {
          dropped,
          usage: {
            inputTokens: typeof usage?.input_tokens === "number" ? usage.input_tokens : null,
            requestChars: requestBody.length,
          },
        }
      : {}),
  }
}

const norm = (s: string | null | undefined) => (s ?? "").toLowerCase().replace(/[^a-z0-9]/g, "")

const quote = (p: { text: string; line: string }) => (p.line.length <= 100 ? `"${p.line}"` : `"${p.text}"`)

export function compareContractSelection(extracted: ExtractedContractData, jev: JevContractSelection): ContractWarning[] {
  const warnings: ContractWarning[] = []
  const capped = (field: CappedField) => (jev.dropped?.[field] ?? 0) > 0
  const fieldOf: Record<string, CappedField> = { vendorName: "vendor", contractNumber: "contractNumber", effectiveDate: "dates", expirationDate: "dates", totalValue: "totalValue", capitalCost: "capitalCost" }
  const warn = (path: string[], message: string) => {
    const field = fieldOf[path[0] ?? ""]
    warnings.push({ path, severity: field && capped(field) ? "info" : "warning", message })
  }
  const floor = (field: CappedField, base: number) => (capped(field) ? Math.max(base, MIN_CAPPED_CONFIDENCE) : base)

  const v = jev.vendor
  if (v && v.value !== null && v.confidence >= floor("vendor", MIN_CONFIDENCE)) {
    const a = norm(extracted.vendorName)
    const b = norm(v.value)
    if (a && b && !a.includes(b) && !b.includes(a)) {
      warn(["vendorName"], `Vendor: the extractor read "${extracted.vendorName}", but a second check of the document points to "${v.value}" (${quote(v)}). Confirm which party is the vendor.`)
    }
  }

  const n = jev.contractNumber
  if (n && n.value !== null && n.confidence >= floor("contractNumber", MIN_CONFIDENCE)) {
    const current = norm(extracted.contractNumber)
    if (!current) warn(["contractNumber"], `Contract number: the extractor left this blank, but the document appears to state "${n.value}" (${quote(n)}).`)
    else if (current !== norm(n.value)) warn(["contractNumber"], `Contract number: the extractor read "${extracted.contractNumber}", but a second check points to "${n.value}" (${quote(n)}).`)
  }

  const t = jev.contractType
  if (t && t.confidence >= MIN_CONFIDENCE && t.value !== extracted.contractType) {
    warn(["contractType"], `Contract type: the extractor chose ${TYPE_LABELS[extracted.contractType] ?? extracted.contractType}, but a second check reads this as ${TYPE_LABELS[t.value] ?? t.value}. The type decides how rebates and capital are tracked.`)
  }

  const dateCheck = (key: "effectiveDate" | "expirationDate", label: string, pick: Pick<string>) => {
    if (!pick || pick.confidence < floor("dates", MIN_CONFIDENCE)) return
    const current = extracted[key] ?? null
    if (pick.value === null) {
      if (key === "expirationDate" && current && !capped("dates")) warn([key], `${label}: the extractor read ${current}, but a second check found no end date, which suggests an evergreen contract. Confirm the term.`)
      return
    }
    if (!current) warn([key], `${label}: the extractor left this blank, but the document appears to state ${pick.value} (${quote(pick)}).`)
    else if (current !== pick.value) warn([key], `${label}: the extractor read ${current}, but a second check of the document points to ${pick.value} (${quote(pick)}).`)
  }
  dateCheck("effectiveDate", "Effective date", jev.effectiveDate)
  dateCheck("expirationDate", "Expiration date", jev.expirationDate)

  const moneyCheck = (key: "totalValue" | "capitalCost", label: string, pick: Pick<number>) => {
    if (!pick || pick.value === null || pick.confidence < floor(key, MIN_MONEY_CONFIDENCE)) return
    const current = extracted[key]
    if (current == null) warn([key], `${label}: the extractor left this blank, but the document appears to state ${pick.text} (${quote(pick)}).`)
    else if (Math.abs(current - pick.value) > 0.5) warn([key], `${label}: the extractor read $${current.toLocaleString("en-US")}, but a second check points to ${pick.text} (${quote(pick)}).`)
  }
  moneyCheck("totalValue", "Total value", jev.totalValue)
  moneyCheck("capitalCost", "Capital cost", jev.capitalCost)

  return warnings
}

export async function checkContractExtractWithJev(opts: {
  extracted: ExtractedContractData
  text: string | null
  fileData?: Uint8Array
  pageCount?: number
  signal?: AbortSignal
  logPrefix: string
}): Promise<ContractWarning[]> {
  const apiKey = process.env.TYPESAFE_API_KEY
  if (!apiKey) return []
  try {
    let text = opts.text
    if (!text && opts.fileData && (opts.pageCount ?? Infinity) <= MAX_OCR_PAGES) {
      text = await ocrPdfBuffer(opts.fileData, { maxPages: MAX_OCR_PAGES, signal: opts.signal, logPrefix: opts.logPrefix })
    }
    if (!text?.trim()) return []
    const selection = await selectContractFieldsWithJev(text, apiKey, opts.signal)
    if (selection.dropped) {
      console.info(`${opts.logPrefix} Jev cross-check candidates dropped to fit the request:`, selection.dropped, selection.usage)
    }
    return compareContractSelection(opts.extracted, selection)
  } catch (err) {
    if (isRequestAborted(err, opts.signal)) throw err
    if (err instanceof JevRequestError && err.status >= 400 && err.status < 500 && err.status !== 429) {
      console.error(`${opts.logPrefix} Jev cross-check rejected: HTTP ${err.status}`, {
        candidateCounts: err.candidateCounts,
        stateChars: err.stateChars,
      })
      return [jevCheckUnavailableWarning()]
    }
    console.warn(`${opts.logPrefix} Jev cross-check skipped:`, err instanceof JevRequestError ? err.message : err)
    return []
  }
}

export const JEV_CHECK_UNAVAILABLE_PREFIX = "Second check could not run:"

export function jevCheckUnavailableWarning(): ContractWarning {
  return {
    path: [],
    severity: "info",
    message: `${JEV_CHECK_UNAVAILABLE_PREFIX} the automated cross-check of vendor, number, dates and amounts did not run for this document. Review those fields against the PDF yourself.`,
  }
}
