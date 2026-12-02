export function fixedTierPays(basis: number): boolean {
  return Number.isFinite(basis) && basis > 0
}

export function fixedTierPayout(amount: number, basis: number): number {
  return fixedTierPays(basis) ? amount : 0
}
