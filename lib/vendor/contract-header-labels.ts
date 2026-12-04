export function contractValueShareLabel(spend: number, contractValue: number): string {
  if (!(contractValue > 0)) return ""
  return `${((spend / contractValue) * 100).toFixed(1)}% of contract value`
}

export function effectiveRateLabel(ratePct: number): string {
  return `${ratePct.toFixed(2)}% effective rate (earned ÷ matched spend in earned periods)`
}
