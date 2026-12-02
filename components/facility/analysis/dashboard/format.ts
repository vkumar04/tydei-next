import { formatCompactCurrency } from "@/lib/formatting"

export function usdCompact(value: number): string {
  return formatCompactCurrency(value, { kDecimals: 1 })
}

export function usdDelta(value: number): string {
  if (value > 0) return `+${usdCompact(value)}`
  return usdCompact(value)
}

export function pctFromFraction(fraction: number, decimals = 2): string {
  return `${(fraction * 100).toFixed(decimals)}%`
}
