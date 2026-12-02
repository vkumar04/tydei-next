export function canonicalizePayorName(raw: string | null | undefined): string {
  return (raw ?? "")
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
}

export function countDistinctPayors(
  rows: readonly { payorName: string }[],
): number {
  const keys = new Set<string>()
  for (const r of rows) {
    const key = canonicalizePayorName(r.payorName)
    if (key) keys.add(key)
  }
  return keys.size
}

export function samePayorName(a: string, b: string): boolean {
  const key = canonicalizePayorName(a)
  return key !== "" && key === canonicalizePayorName(b)
}

const PAYOR_NAME_STOPWORDS = new Set([
  "inc",
  "llc",
  "dba",
  "health",
  "plan",
  "plans",
  "insurance",
  "company",
  "of",
  "the",
  "and",
])

const PAYOR_NAME_ALIASES: ReadonlyArray<readonly [RegExp, string]> = [
  [/\bbcbs\b/g, "blue cross blue shield"],
  [/\bunited ?health ?care\b/g, "unitedhealthcare"],
  [/\bunitedhealth\b/g, "unitedhealthcare"],
  [/\buhc\b/g, "unitedhealthcare"],
  [/\bunited\b/g, "unitedhealthcare"],
]

export function payorNameTokens(raw: string | null | undefined): string[] {
  let text = canonicalizePayorName(raw)
  for (const [pattern, replacement] of PAYOR_NAME_ALIASES) {
    text = text.replace(pattern, replacement)
  }
  return text
    .split(" ")
    .filter((t) => t !== "" && !PAYOR_NAME_STOPWORDS.has(t))
}
