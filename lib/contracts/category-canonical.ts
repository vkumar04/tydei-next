const NOISE_TOKENS = new Set([
  "the",
  "and",
  "of",
  "for",
  "a",
  "an",
])

function lemmatize(token: string): string {
  if (token.length > 3 && token.endsWith("s") && !token.endsWith("ss")) {
    return token.slice(0, -1)
  }
  return token
}

export function canonicalizeCategoryName(input: string | null | undefined): string {
  if (!input) return ""
  const tokens = input
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .toLowerCase()
    .replace(/[-_/&;,]+/g, " ")
    .replace(/[^a-z0-9\s]+/g, " ")
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length > 0 && !NOISE_TOKENS.has(t))
    .map(lemmatize)
  return Array.from(new Set(tokens)).sort().join(" ")
}

export function bucketByCanonical<T extends { name: string }>(
  items: T[],
): Map<string, T[]> {
  const out = new Map<string, T[]>()
  for (const item of items) {
    const key = canonicalizeCategoryName(item.name)
    if (!key) continue
    const list = out.get(key) ?? []
    list.push(item)
    out.set(key, list)
  }
  return out
}

export const UNCATEGORIZED_CATEGORY = "(uncategorized)"
