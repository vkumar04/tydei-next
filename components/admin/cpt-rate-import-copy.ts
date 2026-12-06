export const CPT_RATE_IMPORT_MODE_NOTE =
  "Rates are added or replaced: a row whose CPT code and effective date match an existing rate replaces it, and every other existing rate is kept."

export function cptRateImportSummary(result: {
  added: number
  replaced: number
  skipped: number
  total: number
}): string {
  const parts = [`${result.added} added`, `${result.replaced} replaced`]
  if (result.skipped > 0) parts.push(`${result.skipped} skipped`)
  return `Rates imported: ${parts.join(", ")}. The contract now has ${result.total} rate${result.total === 1 ? "" : "s"}.`
}
