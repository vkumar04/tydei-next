export type RebateMethodName = "cumulative" | "marginal"

export function formatRebateMethodLabel(
  method: RebateMethodName | string | null | undefined,
  opts: { short?: boolean } = {},
): string {
  const m = (method ?? "cumulative") as RebateMethodName
  if (opts.short) {
    return m === "marginal" ? "Bracketed" : "Retroactive"
  }
  return m === "marginal"
    ? "Bracketed (rate per tier band)"
    : "Retroactive (best tier rate × all dollars)"
}

export function describeRebateMethod(
  method: RebateMethodName | string | null | undefined,
): string {
  const m = (method ?? "cumulative") as RebateMethodName
  return m === "marginal"
    ? "Each tier's rate applies only to dollars in that bracket. Tier 1 rate pays on the first slice, tier 2 rate pays on the next slice, etc. (e.g. $200K × 5% + $1.06M × 10% = $116,040 on $1.26M)."
    : "Once the top tier is reached, that tier's rate applies to the whole spend (e.g. $1.26M × 10% = $126,040 on $1.26M). Aka 'Dollar 1' or 'cumulative.'"
}
