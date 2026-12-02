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
