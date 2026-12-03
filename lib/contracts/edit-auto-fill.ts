export function shouldDeriveTotalsOnEdit(
  storedTotalValue: number | string | null | undefined,
): boolean {
  const stored = Number(storedTotalValue ?? 0)
  return !(Number.isFinite(stored) && stored > 0)
}
