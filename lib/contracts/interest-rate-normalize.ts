export function toDisplayInterestRate(interestRate: number): number {
  return Math.round(interestRate * 100 * 1_000_000) / 1_000_000
}

export function fromDisplayInterestRate(displayValue: number): number {
  return displayValue / 100
}

export function normalizeAIInterestRate(
  interestRate: number | null | undefined,
): number {
  const v = interestRate ?? 0
  if (v > 1) return v / 100
  return v
}
