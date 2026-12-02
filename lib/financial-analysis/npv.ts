export function computeNPV(cashflows: number[], discountRate: number): number {
  if (discountRate === 0) {
    let sum = 0
    for (const cf of cashflows) sum += cf
    return sum
  }

  let npv = 0
  for (let t = 0; t < cashflows.length; t++) {
    const cf = cashflows[t] as number
    npv += cf / Math.pow(1 + discountRate, t)
  }
  return npv
}

export interface IRROptions {
  maxIterations?: number
  tolerance?: number
}

export function computeIRR(
  cashflows: number[],
  options?: IRROptions,
): number | null {
  const maxIterations = options?.maxIterations ?? 100
  const tolerance = options?.tolerance ?? 1e-6

  let hasPositive = false
  let hasNegative = false
  for (const cf of cashflows) {
    if (cf > 0) hasPositive = true
    else if (cf < 0) hasNegative = true
  }
  if (!hasPositive || !hasNegative) return null

  let lo = -0.99
  let hi = 10.0

  let npvLo = computeNPV(cashflows, lo)
  let npvHi = computeNPV(cashflows, hi)

  if (npvLo === 0) return lo
  if (npvHi === 0) return hi
  if ((npvLo > 0 && npvHi > 0) || (npvLo < 0 && npvHi < 0)) return null

  for (let i = 0; i < maxIterations; i++) {
    const mid = (lo + hi) / 2
    const npvMid = computeNPV(cashflows, mid)

    if (Math.abs(npvMid) < tolerance) return mid

    if ((npvMid > 0 && npvLo > 0) || (npvMid < 0 && npvLo < 0)) {
      lo = mid
      npvLo = npvMid
    } else {
      hi = mid
      npvHi = npvMid
    }
  }

  return (lo + hi) / 2
}
