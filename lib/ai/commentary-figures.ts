export type CommentaryFigureKind = "usd" | "pct"

export interface CommentaryFigure {
  kind: CommentaryFigureKind
  value: number
}

export const AI_COMMENTARY_LABEL = "AI commentary"

const USD_PATTERN =
  /-?\$\s?(\d[\d,]*(?:\.\d+)?)(?:\s*(thousand|million|billion|[kmb])\b)?/gi
const PCT_PATTERN = /(-?\d[\d,]*(?:\.\d+)?)\s?(?:%|percent\b)/gi

const SCALE: Record<string, number> = {
  k: 1e3,
  thousand: 1e3,
  m: 1e6,
  million: 1e6,
  b: 1e9,
  billion: 1e9,
}

export const USD_RELATIVE_TOLERANCE = 0.05
export const PCT_ABSOLUTE_TOLERANCE = 0.6

function toNumber(raw: string): number {
  return Number(raw.replace(/,/g, ""))
}

export function figuresIn(text: string): CommentaryFigure[] {
  const out: CommentaryFigure[] = []
  for (const m of text.matchAll(USD_PATTERN)) {
    const base = toNumber(m[1] ?? "")
    if (!Number.isFinite(base)) continue
    const scale = m[2] ? (SCALE[m[2].toLowerCase()] ?? 1) : 1
    out.push({ kind: "usd", value: base * scale })
  }
  for (const m of text.matchAll(PCT_PATTERN)) {
    const value = toNumber(m[1] ?? "")
    if (Number.isFinite(value)) out.push({ kind: "pct", value })
  }
  return out
}

export function figureIsComputed(
  figure: CommentaryFigure,
  computed: readonly CommentaryFigure[],
): boolean {
  const v = Math.abs(figure.value)
  return computed.some((c) => {
    if (c.kind !== figure.kind) return false
    const target = Math.abs(c.value)
    if (figure.kind === "pct") return Math.abs(v - target) <= PCT_ABSOLUTE_TOLERANCE
    return Math.abs(v - target) <= Math.max(1, target * USD_RELATIVE_TOLERANCE)
  })
}

function sentencesOf(text: string): string[] {
  return text.split(/(?<=[.!?])\s+/).filter((s) => s.trim().length > 0)
}

export function dropUncomputedFigures(
  text: string,
  computed: readonly CommentaryFigure[],
): string {
  return sentencesOf(text)
    .filter((sentence) =>
      figuresIn(sentence).every((f) => figureIsComputed(f, computed)),
    )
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
