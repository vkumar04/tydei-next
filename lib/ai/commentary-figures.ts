export type CommentaryFigureKind = "usd" | "pct"

export interface CommentaryFigure {
  kind: CommentaryFigureKind
  value: number
}

export const AI_COMMENTARY_LABEL = "AI commentary"

export const USD_RELATIVE_TOLERANCE = 0.05
export const PCT_ABSOLUTE_TOLERANCE = 0.6
export const PCT_RELATIVE_TOLERANCE = 0.15
export const PCT_MIN_TOLERANCE = 0.05

const ONES: Record<string, number> = {
  zero: 0,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  sixteen: 16,
  seventeen: 17,
  eighteen: 18,
  nineteen: 19,
}

const TENS: Record<string, number> = {
  twenty: 20,
  thirty: 30,
  forty: 40,
  fifty: 50,
  sixty: 60,
  seventy: 70,
  eighty: 80,
  ninety: 90,
}

const ONES_WORDS = Object.keys(ONES).join("|")
const TENS_WORDS = Object.keys(TENS).join("|")
const SPELLED_PATTERN = new RegExp(
  `(?<!\\b(?:no|any|every|some|someone|the|this|that|which)\\s)\\b(?:(?:a|one)[\\s-]+hundred|(${TENS_WORDS})(?:[\\s-]+(${ONES_WORDS}))?|(${ONES_WORDS})|half(?:\\s+an?)?)\\b`,
  "gi",
)

export function spelledNumbersToDigits(text: string): string {
  return text.replace(SPELLED_PATTERN, (match, tens?: string, unit?: string, ones?: string) => {
    const lower = match.toLowerCase()
    if (lower.endsWith("hundred")) return "100"
    if (lower.startsWith("half")) return "0.5"
    if (tens) return String(TENS[tens.toLowerCase()]! + (unit ? ONES[unit.toLowerCase()]! : 0))
    if (ones) return String(ONES[ones.toLowerCase()]!)
    return match
  })
}

const NUM = String.raw`(?:\d[\d,]*(?:\.\d+)?|\.\d+)`
const RANGE = String.raw`(${NUM})(?:\s*(?:-|–|—|to)\s*(${NUM}))?`
const CURRENCY_PREFIX = String.raw`(?:\$|€|£|\b(?:USD|EUR|GBP|US\$)\s?)`
const SCALE = String.raw`(?:thousand|million|billion|mm|bn|[kmb])`
const CURRENCY_WORD = String.raw`(?:dollars?|usd|euros?)`

const PREFIXED_MONEY = new RegExp(
  String.raw`-?${CURRENCY_PREFIX}\s?${RANGE}(?:\s*(${SCALE})\b)?`,
  "gi",
)
const SUFFIXED_MONEY = new RegExp(
  String.raw`(?<![\w$€£.])${RANGE}\s*(?:(${SCALE})\b\s*(?:${CURRENCY_WORD}\b)?|(${CURRENCY_WORD})\b)`,
  "gi",
)
const PERCENT = new RegExp(
  String.raw`(?<![\w.])-?${RANGE}\s*(%|percent(?:age)?(?:\s+points?)?\b|pp\b|pct\b|bps\b|basis\s+points?\b)`,
  "gi",
)
const IN_HUNDRED = new RegExp(String.raw`(?<![\w.])(${NUM})\s+(?:in|out\s+of)\s+(100|10)\b`, "gi")

const SCALE_VALUE: Record<string, number> = {
  k: 1e3,
  thousand: 1e3,
  m: 1e6,
  mm: 1e6,
  million: 1e6,
  b: 1e9,
  bn: 1e9,
  billion: 1e9,
}

const PROBABILITY_WORD =
  /\b(?:probabilit(?:y|ies)|odds|chances?|likelihood|likely|win(?:s|ning|nable)?|conversion(?:s)?|convert(?:s|ing)?)\b/i
const NUMERIC_TOKEN = /(?:\d|\.\d)/
const PROXIMITY_WORDS = 6

function toNumber(raw: string | undefined): number | null {
  if (raw == null) return null
  const n = Number(raw.replace(/,/g, ""))
  return Number.isFinite(n) ? n : null
}

function rangeValues(a: string | undefined, b: string | undefined): number[] {
  return [toNumber(a), toNumber(b)].filter((n): n is number => n != null)
}

function scaleOf(raw: string | undefined): number {
  return raw ? (SCALE_VALUE[raw.toLowerCase()] ?? 1) : 1
}

function percentValue(value: number, unit: string): number {
  return /^(?:bps|basis)/i.test(unit) ? value / 100 : value
}

export function figuresIn(text: string): CommentaryFigure[] {
  const normalized = spelledNumbersToDigits(text)
  const out: CommentaryFigure[] = []
  const claimed: [number, number][] = []
  const claim = (m: RegExpMatchArray) => {
    const start = m.index ?? 0
    claimed.push([start, start + m[0].length])
  }
  const isClaimed = (m: RegExpMatchArray) => {
    const start = m.index ?? 0
    return claimed.some(([s, e]) => start >= s && start < e)
  }

  for (const m of normalized.matchAll(PREFIXED_MONEY)) {
    claim(m)
    const scale = scaleOf(m[3])
    for (const v of rangeValues(m[1], m[2])) out.push({ kind: "usd", value: v * scale })
  }
  for (const m of normalized.matchAll(PERCENT)) {
    if (isClaimed(m)) continue
    claim(m)
    for (const v of rangeValues(m[1], m[2])) out.push({ kind: "pct", value: percentValue(v, m[3] ?? "") })
  }
  for (const m of normalized.matchAll(SUFFIXED_MONEY)) {
    if (isClaimed(m)) continue
    claim(m)
    const scale = scaleOf(m[3])
    for (const v of rangeValues(m[1], m[2])) out.push({ kind: "usd", value: v * scale })
  }
  for (const m of normalized.matchAll(IN_HUNDRED)) {
    if (isClaimed(m)) continue
    const n = toNumber(m[1])
    const d = toNumber(m[2])
    if (n != null && d != null && d > 0) out.push({ kind: "pct", value: (n / d) * 100 })
  }
  return out
}

export function mentionsProbability(sentence: string): boolean {
  const words = spelledNumbersToDigits(sentence).split(/\s+/)
  for (let i = 0; i < words.length; i++) {
    if (!PROBABILITY_WORD.test(words[i] ?? "")) continue
    const from = Math.max(0, i - PROXIMITY_WORDS)
    const to = Math.min(words.length, i + PROXIMITY_WORDS + 1)
    for (let j = from; j < to; j++) {
      if (NUMERIC_TOKEN.test(words[j] ?? "")) return true
    }
  }
  return false
}

function pctTolerance(target: number): number {
  return Math.max(
    PCT_MIN_TOLERANCE,
    Math.min(PCT_ABSOLUTE_TOLERANCE, Math.abs(target) * PCT_RELATIVE_TOLERANCE),
  )
}

export function figureIsComputed(
  figure: CommentaryFigure,
  computed: readonly CommentaryFigure[],
): boolean {
  const v = Math.abs(figure.value)
  return computed.some((c) => {
    if (c.kind !== figure.kind) return false
    const target = Math.abs(c.value)
    if (figure.kind === "pct") return Math.abs(v - target) <= pctTolerance(target)
    return Math.abs(v - target) <= Math.max(1, target * USD_RELATIVE_TOLERANCE)
  })
}

function sentencesOf(text: string): string[] {
  return text.split(/(?<=[.!?])\s+(?=[A-Z0-9"'(])/).filter((s) => s.trim().length > 0)
}

export function sentenceIsAllowed(
  sentence: string,
  computed: readonly CommentaryFigure[],
): boolean {
  if (mentionsProbability(sentence)) return false
  return figuresIn(sentence).every((f) => figureIsComputed(f, computed))
}

export function dropUncomputedFigures(
  text: string,
  computed: readonly CommentaryFigure[],
): string {
  return sentencesOf(text)
    .filter((sentence) => sentenceIsAllowed(sentence, computed))
    .join(" ")
    .trim()
}

export function usdFigures(values: readonly (number | null | undefined)[]): CommentaryFigure[] {
  return values
    .filter((v): v is number => typeof v === "number" && Number.isFinite(v))
    .map((value) => ({ kind: "usd" as const, value }))
}

export function pctFigures(values: readonly (number | null | undefined)[]): CommentaryFigure[] {
  return values
    .filter((v): v is number => typeof v === "number" && Number.isFinite(v))
    .map((value) => ({ kind: "pct" as const, value }))
}
