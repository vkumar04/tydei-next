export interface EscalatePriceInput {
  basePrice: number
  escalatorPercent?: number | null | undefined
  effectiveDate?: Date | null | undefined
  asOf?: Date
}

export interface EscalatePriceResult {
  basePrice: number
  escalatedPrice: number
  yearsElapsed: number
  appliedRate: number
}

const MS_PER_YEAR = 365.25 * 24 * 60 * 60 * 1000

export function escalatePrice(
  input: EscalatePriceInput,
): EscalatePriceResult {
  const basePrice = Number.isFinite(input.basePrice) ? input.basePrice : 0
  const rawRate = input.escalatorPercent
  const rate =
    rawRate == null || Number(rawRate) <= 0 ? 0 : Number(rawRate)
  const effective = input.effectiveDate ?? null
  if (rate === 0 || !effective) {
    return {
      basePrice,
      escalatedPrice: basePrice,
      yearsElapsed: 0,
      appliedRate: 0,
    }
  }
  const asOf = input.asOf ?? new Date()
  const yearsElapsed = Math.max(
    0,
    (asOf.getTime() - effective.getTime()) / MS_PER_YEAR,
  )
  const escalated = basePrice * Math.pow(1 + rate, yearsElapsed)
  return {
    basePrice,
    escalatedPrice: escalated,
    yearsElapsed,
    appliedRate: rate,
  }
}

export function escalatePriceStep(
  input: EscalatePriceInput,
): EscalatePriceResult {
  const result = escalatePrice(input)
  if (result.appliedRate === 0) return result
  const steppedYears = Math.floor(result.yearsElapsed)
  const escalated =
    result.basePrice * Math.pow(1 + result.appliedRate, steppedYears)
  return {
    ...result,
    escalatedPrice: escalated,
    yearsElapsed: steppedYears,
  }
}
