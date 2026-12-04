export function payorClassesSeenLabel(commercialOrPrivate: number, total: number): string {
  return `${total} payor class${total === 1 ? "" : "es"} seen · ${commercialOrPrivate} commercial or private`
}

export function savingsOverCasesLabel(caseCount: number): string {
  return `Savings over the cases in this data (${caseCount} case${caseCount === 1 ? "" : "s"}):`
}

export function casesShownLabel(shown: number, total: number): string | null {
  if (total <= shown) return null
  return `Showing ${shown.toLocaleString()} of ${total.toLocaleString()} cases, most recent first`
}
