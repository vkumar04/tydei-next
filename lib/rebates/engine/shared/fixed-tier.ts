export function fixedTierPays(basis: number): boolean {
  return Number.isFinite(basis) && basis > 0
}

export function fixedTierPayout(amount: number, basis: number): number {
  return fixedTierPays(basis) ? amount : 0
}

export function fixedTierProjectionBasis(spend: number, tierFloor: number): number {
  return Math.max(spend, tierFloor, Number.MIN_VALUE)
}
