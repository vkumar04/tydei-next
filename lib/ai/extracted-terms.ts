export const KNOWN_TERM_TYPES = [
  "spend_rebate",
  "volume_rebate",
  "price_reduction",
  "market_share",
  "market_share_price_reduction",
  "capitated_price_reduction",
  "capitated_pricing_rebate",
  "po_rebate",
  "carve_out",
  "payment_rebate",
  "compliance_rebate",
  "fixed_fee",
  "locked_pricing",
  "rebate_per_use",
] as const

export type KnownTermType = (typeof KNOWN_TERM_TYPES)[number]

const TERM_TYPE_ALIASES: Record<string, KnownTermType> = {
  growth_rebate: "spend_rebate",
}

export const EQUIPMENT_CONTRIBUTION_TERM_TYPE = "tie_in_equipment_contribution"

const EQUIPMENT_CONTRIBUTION_TERM_TYPES = new Set([
  EQUIPMENT_CONTRIBUTION_TERM_TYPE,
  "equipment_contribution",
  "equipment_contribution_schedule",
  "equipment_payment",
  "equipment_payment_schedule",
  "capital_payment",
  "capital_payment_schedule",
  "capital_contribution",
  "capital_schedule",
  "amortization_schedule",
])

const EQUIPMENT_CONTRIBUTION_TIER_TYPES = new Set([
  "equipment_contribution",
  "equipment_payment",
  "capital_payment",
  "capital_contribution",
])

const SCHEDULED_PAYMENT_TIER_TYPES = new Set(["fixed_payment", "scheduled_payment"])

const EQUIPMENT_NAME_SUBJECT = /\b(?:equipment|capital)\b/i
const EQUIPMENT_NAME_OBLIGATION = /\b(?:contributions?|payments?|amortization|installments?)\b/i

function nameDescribesEquipmentSchedule(name: string | null | undefined): boolean {
  const n = name ?? ""
  return EQUIPMENT_NAME_SUBJECT.test(n) && EQUIPMENT_NAME_OBLIGATION.test(n)
}

const PLACEHOLDER_EXACT = new Set([
  "",
  "n/a",
  "na",
  "n.a.",
  "#n/a",
  "none",
  "null",
  "nil",
  "undefined",
  "unknown",
  "tbd",
  "tba",
  "untitled",
  "placeholder",
  "no terms",
  "no rebate terms",
  "no tiers",
  "-",
  "--",
  "?",
])

const PLACEHOLDER_PATTERNS: readonly RegExp[] = [
  /^no\s+(?:\w+\s+){0,2}(?:terms?|rebates?|tiers?)\s+(?:are\s+|were\s+)?(?:visible|found|available|specified|stated|listed|provided|identified|extracted|present|detected|applicable|defined)\b.*$/,
  /^(?:\w+\s+){0,3}(?:(?:are|is|were|was)\s+)?not\s+(?:specified|visible|available|found|provided|stated|applicable|determined|disclosed|legible|readable)(?:\s+(?:in|on|from|within)\b.*)?$/,
  /\b(?:unable|failed)\s+to\s+(?:extract|determine|read|find|locate|identify)\b/,
  /\b(?:cannot|can't|could\s+not|couldn't)\s+(?:be\s+)?(?:extract|determine|read|find|locate|identif)/,
  /^(?:unknown|unnamed|unspecified|untitled|placeholder|missing)\s+(?:term|rebate|tier|structure)s?$/,
  /^(?:term|rebate)\s*(?:name)?\s*(?:unknown|unspecified|n\/a|tbd)$/,
  /^to\s+be\s+(?:determined|confirmed|defined)$/,
]

export function normalizeTermTypeKey(raw: string | null | undefined): string {
  return (raw ?? "")
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_")
}

export function mapExtractedTermType(
  raw: string | null | undefined,
): KnownTermType | null {
  const key = normalizeTermTypeKey(raw)
  if ((KNOWN_TERM_TYPES as readonly string[]).includes(key)) return key as KnownTermType
  return TERM_TYPE_ALIASES[key] ?? null
}

export function isPlaceholderTermName(name: string | null | undefined): boolean {
  const t = (name ?? "").trim().toLowerCase().replace(/\s+/g, " ")
  if (PLACEHOLDER_EXACT.has(t)) return true
  return PLACEHOLDER_PATTERNS.some((re) => re.test(t))
}

export const PLACEHOLDER_TERM_NAME_MESSAGE =
  "Term name is a placeholder (for example \"No terms visible\" or \"N/A\"). Give the term its real name, or remove it."

export interface ExtractedTierLike {
  tierNumber?: number | null
  tierName?: string | null
  rebateType?: string | null
  rebateValue?: number | null
}

export interface ExtractedTermLike {
  termName?: string | null
  termType?: string | null
  appliesTo?: string | null
  evaluationPeriod?: string | null
  performancePeriod?: string | null
  paymentTiming?: string | null
  tiers?: readonly ExtractedTierLike[] | null
}

export function isEquipmentContributionTerm(term: ExtractedTermLike): boolean {
  if (EQUIPMENT_CONTRIBUTION_TERM_TYPES.has(normalizeTermTypeKey(term.termType))) return true
  if (mapExtractedTermType(term.termType) !== null) return false
  const tiers = term.tiers ?? []
  if (tiers.length === 0) return false
  const tierTypes = tiers.map((t) => normalizeTermTypeKey(t.rebateType))
  if (tierTypes.some((t) => EQUIPMENT_CONTRIBUTION_TIER_TYPES.has(t))) return true
  if (!nameDescribesEquipmentSchedule(term.termName)) return false
  if (tierTypes.some((t) => SCHEDULED_PAYMENT_TIER_TYPES.has(t))) return true
  return tierTypes.every((t) => t !== "percent_of_spend")
}

export type DroppedTermReason = "placeholder_name" | "unknown_type_without_tiers"

export interface DroppedExtractedTerm {
  termName: string
  termType: string
  reason: DroppedTermReason
}

export function sanitizeExtractedTerms<T extends ExtractedTermLike>(
  terms: readonly T[] | null | undefined,
): { terms: T[]; dropped: DroppedExtractedTerm[] } {
  const kept: T[] = []
  const dropped: DroppedExtractedTerm[] = []
  for (const term of terms ?? []) {
    const termName = (term.termName ?? "").trim()
    const termType = (term.termType ?? "").trim()
    if (isPlaceholderTermName(termName)) {
      dropped.push({ termName, termType, reason: "placeholder_name" })
      continue
    }
    const known =
      mapExtractedTermType(termType) !== null || isEquipmentContributionTerm(term)
    if (!known && (term.tiers ?? []).length === 0) {
      dropped.push({ termName, termType, reason: "unknown_type_without_tiers" })
      continue
    }
    kept.push(term)
  }
  return { terms: kept, dropped }
}

export function describeDroppedTerm(d: DroppedExtractedTerm): string {
  const name = d.termName ? `"${d.termName}"` : "An unnamed term"
  return d.reason === "placeholder_name"
    ? `${name} is a placeholder, not a contract term, and was left out.`
    : `${name} has the unrecognized type "${d.termType || "none"}" and no tiers, so it was left out.`
}

export type ExtractionPeriod = "monthly" | "quarterly" | "semi_annual" | "annual"

const EXTRACTION_PERIODS: readonly string[] = ["monthly", "quarterly", "semi_annual", "annual"]

export function toExtractionPeriod(raw: string | null | undefined): ExtractionPeriod | null {
  const key = normalizeTermTypeKey(raw).replace("semiannual", "semi_annual")
  return EXTRACTION_PERIODS.includes(key) ? (key as ExtractionPeriod) : null
}

export function extractedEvaluationPeriod(term: ExtractedTermLike): ExtractionPeriod | null {
  return toExtractionPeriod(term.evaluationPeriod) ?? toExtractionPeriod(term.performancePeriod)
}

const ALL_PRODUCTS_SCOPES = new Set([
  "",
  "all",
  "all_products",
  "all_product",
  "all_items",
  "all_purchases",
  "all_spend",
  "all_categories",
  "all_eligible_products",
  "entire_contract",
  "contract_wide",
  "n/a",
  "na",
  "none",
  "null",
  "unknown",
  "not_specified",
])

export type ExtractedTermScope =
  | { appliesTo: "all_products"; scopeLabel: null }
  | { appliesTo: "specific_items"; scopeLabel: null }
  | { appliesTo: "specific_category"; scopeLabel: string | null }

const ALL_SCOPE_NOUN = /\b(?:products?|purchases?|spend|items?|skus?|goods|supplies)\b/
const ALL_SCOPE_FILLER = new Set([
  "all",
  "of",
  "the",
  "a",
  "any",
  "and",
  "or",
  "by",
  "from",
  "under",
  "on",
  "in",
  "to",
  "this",
  "that",
  "these",
  "eligible",
  "qualifying",
  "qualified",
  "covered",
  "contract",
  "contracted",
  "agreement",
  "purchased",
  "purchase",
  "purchases",
  "bought",
  "sold",
  "products",
  "product",
  "spend",
  "items",
  "item",
  "skus",
  "sku",
  "goods",
  "supplies",
  "vendor",
  "supplier",
  "company",
  "manufacturer",
  "facility",
  "customer",
  "total",
  "net",
  "inc",
  "llc",
  "corp",
  "corporation",
  "co",
])

function scopeWordKey(word: string): string {
  return word.toLowerCase().replace(/[^a-z0-9]+/g, "")
}

function vendorNameWords(vendorName: string | null | undefined): Set<string> {
  return new Set(
    (vendorName ?? "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, " ")
      .split(" ")
      .filter((w) => w.length > 1),
  )
}

function isAllProductsPhrase(raw: string, vendorName: string | null | undefined): boolean {
  const text = raw.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()
  if (!/^all\b/.test(text) || !ALL_SCOPE_NOUN.test(text)) return false
  const vendorWords = vendorNameWords(vendorName)
  return text
    .split(" ")
    .every((w) => ALL_SCOPE_FILLER.has(w) || vendorWords.has(w))
}

const SCOPE_LABEL_KEPT_WORDS = new Set(["total", "net"])

export function stripScopeLabelFiller(
  label: string,
  options: { vendorName?: string | null } = {},
): string {
  const vendorWords = vendorNameWords(options.vendorName)
  const droppable = (word: string) => {
    const parts = word
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, " ")
      .trim()
      .split(" ")
      .filter(Boolean)
    if (parts.length === 0) return true
    return parts.every(
      (w) => (ALL_SCOPE_FILLER.has(w) && !SCOPE_LABEL_KEPT_WORDS.has(w)) || vendorWords.has(w),
    )
  }
  const words = label.trim().split(/\s+/).filter(Boolean)
  let start = 0
  let end = words.length
  while (start < end && droppable(words[start]!)) start += 1
  while (end > start && droppable(words[end - 1]!)) end -= 1
  return words
    .slice(start, end)
    .join(" ")
    .replace(/^[^A-Za-z0-9(]+|[^A-Za-z0-9)]+$/g, "")
}

export function extractedTermScope(
  appliesTo: string | null | undefined,
  options: { vendorName?: string | null } = {},
): ExtractedTermScope {
  const raw = (appliesTo ?? "").trim()
  const key = normalizeTermTypeKey(raw)
  if (ALL_PRODUCTS_SCOPES.has(key)) return { appliesTo: "all_products", scopeLabel: null }
  if (key === "specific_items" || key === "specific_reference") {
    return { appliesTo: "specific_items", scopeLabel: null }
  }
  if (key === "specific_category" || key === "specific_categories") {
    return { appliesTo: "specific_category", scopeLabel: null }
  }
  if (isAllProductsPhrase(raw, options.vendorName)) {
    return { appliesTo: "all_products", scopeLabel: null }
  }
  return { appliesTo: "specific_category", scopeLabel: raw }
}

function splitScopeLabel(label: string): string[] {
  return label
    .split(/\s*(?:,|;|\/|&|\band\b)\s*/i)
    .map((p) => p.trim())
    .filter((p) => p.length > 1)
}

export function scopeLabelCandidateGroups(
  label: string,
  options: { vendorName?: string | null } = {},
): string[][] {
  const whole = label.trim()
  if (!whole) return []
  const seen = new Set<string>([scopeWordKey(whole)])
  const fresh = (candidates: string[]) =>
    candidates.filter((c) => {
      const key = scopeWordKey(c)
      if (c.length < 2 || !key || seen.has(key)) return false
      seen.add(key)
      return true
    })
  const stripped = stripScopeLabelFiller(whole, options)
  const strippedGroup = fresh([stripped])
  const parts = fresh(
    [...splitScopeLabel(whole), ...splitScopeLabel(stripped)].flatMap((part) => [
      part,
      stripScopeLabelFiller(part, options),
    ]),
  )
  return [[whole], strippedGroup, parts].filter((group) => group.length > 0)
}

export function scopeLabelCandidates(
  label: string,
  options: { vendorName?: string | null } = {},
): string[] {
  return scopeLabelCandidateGroups(label, options).flat()
}

export async function resolveScopeLabel<T>(
  label: string,
  lookup: (candidate: string) => Promise<T | null | undefined>,
  options: { vendorName?: string | null } = {},
): Promise<T[]> {
  for (const group of scopeLabelCandidateGroups(label, options)) {
    const hits: T[] = []
    for (const candidate of group) {
      const hit = await lookup(candidate)
      if (hit != null) hits.push(hit)
    }
    if (hits.length > 0) return hits
  }
  return []
}

export function periodsPerYear(cadence: ExtractionPeriod): number {
  switch (cadence) {
    case "monthly":
      return 12
    case "quarterly":
      return 4
    case "semi_annual":
      return 2
    case "annual":
      return 1
  }
}

export interface EquipmentContributionRow {
  periodNumber: number
  amortizationDue: number
}

export interface EquipmentContributionSchedule {
  termName: string
  cadence: ExtractionPeriod
  rows: EquipmentContributionRow[]
  total: number
  warnings: string[]
}

type PeriodSpan =
  | { kind: "range"; start: number; end: number }
  | { kind: "remaining" }
  | null

function parsePeriodSpan(tierName: string | null | undefined, perYear: number): PeriodSpan {
  const name = (tierName ?? "").toLowerCase()
  if (!name) return null
  const range = name.match(/periods?\s*(\d+)\s*(?:-|–|—|to|through|thru|&|and)\s*(\d+)/)
  if (range) {
    const start = Number(range[1])
    const end = Number(range[2])
    if (start >= 1 && end >= start) return { kind: "range", start, end }
  }
  const single = name.match(/period\s*#?\s*(\d+)/)
  if (single) {
    const n = Number(single[1])
    if (n >= 1) return { kind: "range", start: n, end: n }
  }
  const yearRange = name.match(/years?\s*(\d+)\s*(?:-|–|—|to|through|thru|&|and)\s*(\d+)/)
  if (yearRange) {
    const start = Number(yearRange[1])
    const end = Number(yearRange[2])
    if (start >= 1 && end >= start) {
      return { kind: "range", start: (start - 1) * perYear + 1, end: end * perYear }
    }
  }
  const year = name.match(/year\s*#?\s*(\d+)/)
  if (year) {
    const y = Number(year[1])
    if (y >= 1) return { kind: "range", start: (y - 1) * perYear + 1, end: y * perYear }
  }
  if (/\b(remaining|thereafter|balance of term|rest of term)\b/.test(name)) {
    return { kind: "remaining" }
  }
  return null
}

function money(n: number): string {
  return n.toLocaleString("en-US", { style: "currency", currency: "USD" })
}

export function buildEquipmentContributionSchedule(input: {
  term: ExtractedTermLike
  paymentCadence?: string | null
  termMonths?: number | null
  capitalCost?: number | null
}): EquipmentContributionSchedule | null {
  const { term } = input
  const tiers = [...(term.tiers ?? [])]
    .map((t, idx) => ({ ...t, order: t.tierNumber ?? idx + 1 }))
    .sort((a, b) => a.order - b.order)
    .filter((t) => typeof t.rebateValue === "number" && Number.isFinite(t.rebateValue) && t.rebateValue > 0)
  if (tiers.length === 0) return null

  const cadence =
    toExtractionPeriod(input.paymentCadence) ??
    toExtractionPeriod(term.paymentTiming) ??
    extractedEvaluationPeriod(term) ??
    "monthly"
  const perYear = periodsPerYear(cadence)
  const termName = (term.termName ?? "").trim() || "Equipment contribution schedule"
  const warnings: string[] = []
  const expectedPeriods =
    input.termMonths && input.termMonths > 0
      ? Math.ceil((input.termMonths * perYear) / 12)
      : null

  const spans = tiers.map((t) => parsePeriodSpan(t.tierName, perYear))
  const rows: EquipmentContributionRow[] = []
  const anyParsed = spans.some((s) => s !== null)

  if (anyParsed) {
    let cursor = 1
    for (const [i, tier] of tiers.entries()) {
      const span = spans[i]
      let start = cursor
      let end = cursor
      if (span?.kind === "range") {
        start = span.start
        end = span.end
      } else if (span?.kind === "remaining") {
        end = expectedPeriods !== null && expectedPeriods >= cursor ? expectedPeriods : cursor
        if (expectedPeriods === null) {
          warnings.push(
            `"${tier.tierName}" has no end period and the financing term is unknown, so it was entered as one period. Add the remaining periods on the capital schedule.`,
          )
        }
      } else {
        warnings.push(
          `Could not read which periods "${tier.tierName ?? `step ${tier.order}`}" covers, so it was entered as period ${cursor}. Check the capital schedule.`,
        )
      }
      for (let p = start; p <= end; p++) {
        rows.push({ periodNumber: p, amortizationDue: tier.rebateValue as number })
      }
      cursor = end + 1
    }
  } else {
    const perStep =
      expectedPeriods !== null && expectedPeriods % tiers.length === 0
        ? expectedPeriods / tiers.length
        : 1
    warnings.push(
      perStep === 1
        ? `The schedule steps name no periods, so each of the ${tiers.length} amounts was entered as one ${cadence.replace("_", "-")} period. Check the capital schedule.`
        : `The schedule steps name no periods, so each of the ${tiers.length} amounts was spread over ${perStep} ${cadence.replace("_", "-")} periods to fill the ${expectedPeriods}-period term. Check the capital schedule.`,
    )
    let p = 1
    for (const tier of tiers) {
      for (let k = 0; k < perStep; k++) {
        rows.push({ periodNumber: p, amortizationDue: tier.rebateValue as number })
        p += 1
      }
    }
  }

  const byPeriod = new Map<number, number>()
  for (const r of rows) {
    if (byPeriod.has(r.periodNumber)) {
      warnings.push(
        `Period ${r.periodNumber} appears in more than one schedule step; the later amount was kept.`,
      )
    }
    byPeriod.set(r.periodNumber, r.amortizationDue)
  }
  const ordered = [...byPeriod.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([periodNumber, amortizationDue]) => ({ periodNumber, amortizationDue }))
  const last = ordered[ordered.length - 1]!.periodNumber
  if (ordered.length !== last) {
    warnings.push(
      `The schedule skips ${last - ordered.length} period(s) between 1 and ${last}. Check the capital schedule.`,
    )
  }
  if (expectedPeriods !== null && last !== expectedPeriods) {
    warnings.push(
      `The schedule covers ${last} ${cadence.replace("_", "-")} period(s) but the ${input.termMonths}-month term has ${expectedPeriods}.`,
    )
  }
  const total = Math.round(ordered.reduce((s, r) => s + r.amortizationDue, 0) * 100) / 100
  if (
    input.capitalCost &&
    input.capitalCost > 0 &&
    Math.abs(total - input.capitalCost) > Math.max(1, input.capitalCost * 0.005)
  ) {
    warnings.push(
      `The scheduled contributions total ${money(total)}, but the equipment cost is ${money(input.capitalCost)}. The difference may be interest; check both figures.`,
    )
  }
  return { termName, cadence, rows: ordered, total, warnings }
}

export interface PreparedExtractedTerms<T extends ExtractedTermLike> {
  rebateTerms: (T & { mappedTermType: KnownTermType })[]
  equipmentTerms: T[]
  dropped: DroppedExtractedTerm[]
  unknownTypeTerms: T[]
}

export function prepareExtractedTerms<T extends ExtractedTermLike>(
  terms: readonly T[] | null | undefined,
): PreparedExtractedTerms<T> {
  const { terms: kept, dropped } = sanitizeExtractedTerms(terms)
  const rebateTerms: (T & { mappedTermType: KnownTermType })[] = []
  const equipmentTerms: T[] = []
  const unknownTypeTerms: T[] = []
  for (const term of kept) {
    if (isEquipmentContributionTerm(term)) {
      equipmentTerms.push(term)
      continue
    }
    const mappedTermType = mapExtractedTermType(term.termType)
    if (mappedTermType === null) {
      unknownTypeTerms.push(term)
      continue
    }
    rebateTerms.push({ ...term, mappedTermType })
  }
  return { rebateTerms, equipmentTerms, dropped, unknownTypeTerms }
}

export function describeUnknownTypeTerm(term: ExtractedTermLike): string {
  return `"${(term.termName ?? "").trim()}" has the unrecognized type "${(term.termType ?? "").trim() || "none"}" and was not added as a rebate term. Add it by hand with the right type.`
}
