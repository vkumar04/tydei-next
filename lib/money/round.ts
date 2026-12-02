import Decimal from "decimal.js"

export function roundToCents(amount: number): number {
  if (!Number.isFinite(amount)) return 0
  return new Decimal(amount).toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toNumber()
}

export function roundTo(value: number, decimalPlaces: number): number {
  if (!Number.isFinite(value)) return 0
  return new Decimal(value)
    .toDecimalPlaces(decimalPlaces, Decimal.ROUND_HALF_UP)
    .toNumber()
}

export function sumToCents(amounts: readonly number[]): number {
  let total = 0
  for (const a of amounts) if (Number.isFinite(a)) total += a
  return roundToCents(total)
}
