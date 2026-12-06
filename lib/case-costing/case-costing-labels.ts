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

const PAYOR_CLASS_DISPLAY: Record<string, string> = {
  blue_cross: "Blue Cross",
  bcbs: "BCBS",
  self_pay: "Self-pay",
  workers_comp: "Workers' comp",
  medicare_advantage: "Medicare Advantage",
  medicaid_managed: "Managed Medicaid",
  uhc: "UHC",
}

export function payorClassDisplayLabel(raw: string | null | undefined): string | null {
  const value = raw?.trim()
  if (!value) return null
  const key = value.toLowerCase()
  if (Object.prototype.hasOwnProperty.call(PAYOR_CLASS_DISPLAY, key)) {
    return PAYOR_CLASS_DISPLAY[key]!
  }
  if (value !== key && !value.includes("_")) return value
  return key
    .split(/[_\s]+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ")
}
