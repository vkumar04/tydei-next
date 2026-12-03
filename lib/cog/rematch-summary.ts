export interface RematchSummaryInput {
  vendorsProcessed: number
  recordsScanned: number
  recordsChanged: number
  onContract: number
  priceVariance: number
  offContract: number
  outOfScope: number
  unknownVendor: number
  pending: number
}

function plural(n: number, one: string, many: string): string {
  return `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`
}

export function rematchSummaryMessage(r: RematchSummaryInput): string {
  const head =
    r.recordsScanned === 0
      ? "No records to re-match: no contracted vendor has COG rows"
      : `Re-matched ${plural(r.recordsScanned, "record", "records")} across ${plural(
          r.vendorsProcessed,
          "contracted vendor",
          "contracted vendors",
        )}; ${plural(r.recordsChanged, "record", "records")} changed`
  const parts: string[] = []
  if (r.onContract) parts.push(`${r.onContract.toLocaleString("en-US")} on contract`)
  if (r.priceVariance)
    parts.push(`${r.priceVariance.toLocaleString("en-US")} price variance`)
  if (r.offContract)
    parts.push(`${r.offContract.toLocaleString("en-US")} off contract`)
  if (r.outOfScope)
    parts.push(`${r.outOfScope.toLocaleString("en-US")} out of scope`)
  if (r.unknownVendor)
    parts.push(`${r.unknownVendor.toLocaleString("en-US")} unknown vendor`)
  if (r.pending) parts.push(`${r.pending.toLocaleString("en-US")} not yet matched`)
  return parts.length > 0
    ? `${head}. All COG records now: ${parts.join(", ")}.`
    : `${head}.`
}
