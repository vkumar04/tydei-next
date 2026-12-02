import { normalizeCategoryKey } from "@/lib/categories/normalize-key"

const normalize = normalizeCategoryKey

const STOP = new Set(["and", "the", "of", "ortho", "general"])

function tokenize(s: string): string[] {
  return normalize(s)
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 3 && !STOP.has(t))
}

export function scoreCategoryMatch(raw: string, canonical: string): number {
  const a = tokenize(raw)
  const b = tokenize(canonical)
  if (a.length === 0 || b.length === 0) return 0
  let hit = 0
  for (const ta of a) {
    if (
      b.some(
        (tb) =>
          ta === tb ||
          (ta.length >= 4 && tb.startsWith(ta.slice(0, 4))) ||
          (tb.length >= 4 && ta.startsWith(tb.slice(0, 4))),
      )
    )
      hit++
  }
  return hit / a.length
}

export function suggestTarget(
  raw: string,
  canonicalNames: string[],
): string | null {
  let best: { name: string; score: number } | null = null
  for (const name of canonicalNames) {
    const score = scoreCategoryMatch(raw, name)
    if (score >= 0.5 && (!best || score > best.score)) best = { name, score }
  }
  return best?.name ?? null
}
