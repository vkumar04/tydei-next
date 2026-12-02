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

export function canonicalizePayorWords(raw: string | null | undefined): string {
  return canonicalizePayorName((raw ?? "").replace(/['\u2018\u2019`]/g, ""))
}

export function samePayorName(a: string, b: string): boolean {
  const key = canonicalizePayorName(a)
  return key !== "" && key === canonicalizePayorName(b)
}

const PAYOR_NAME_NOISE = new Set([
  "inc",
  "llc",
  "dba",
  "plan",
  "plans",
  "insurance",
  "company",
  "of",
  "the",
  "and",
])

const PAYOR_NAME_STOPWORDS = new Set([...PAYOR_NAME_NOISE, "health"])

const PAYOR_NAME_ALIASES: ReadonlyArray<readonly [RegExp, string]> = [
  [/\bbc ?bs\b/g, "blue cross blue shield"],
  [/\bbluecross\b/g, "blue cross"],
  [/\bblueshield\b/g, "blue shield"],
  [/\bunited ?health ?care\b/g, "unitedhealthcare"],
  [/\bunitedhealth\b/g, "unitedhealthcare"],
  [/\buhc\b/g, "unitedhealthcare"],
  [/\bunited\b/g, "unitedhealthcare"],
]

const PAYOR_BRAND_TOKENS = new Set([
  "aetna",
  "ambetter",
  "amerigroup",
  "anthem",
  "caresource",
  "carefirst",
  "centene",
  "champva",
  "cigna",
  "connecticare",
  "geisinger",
  "highmark",
  "humana",
  "kaiser",
  "medica",
  "molina",
  "oscar",
  "premera",
  "regence",
  "tricare",
  "unitedhealthcare",
  "wellcare",
  "wellpoint",
])

export function isPayorBrandToken(token: string): boolean {
  return PAYOR_BRAND_TOKENS.has(token)
}

function aliasedPayorWords(raw: string | null | undefined): string[] {
  let text = canonicalizePayorWords(raw)
  for (const [pattern, replacement] of PAYOR_NAME_ALIASES) {
    text = text.replace(pattern, replacement)
  }
  return text.split(" ").filter((t) => t !== "")
}

export function payorNameTokens(raw: string | null | undefined): string[] {
  return aliasedPayorWords(raw).filter((t) => !PAYOR_NAME_STOPWORDS.has(t))
}

export function payorNamePhrase(raw: string | null | undefined): string[] {
  return aliasedPayorWords(raw).filter((t) => !PAYOR_NAME_NOISE.has(t))
}
