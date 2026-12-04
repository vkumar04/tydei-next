export type VarianceDirection = "overcharge" | "undercharge" | "at_price"
export type VarianceSeverity = "acceptable" | "warning" | "critical"

export interface VarianceResult {
  variancePercent: number
  direction: VarianceDirection
  severity: VarianceSeverity
  dollarImpact: number
}

export interface InvoiceLineForVariance {
  id: string
  contractId: string
  vendorItemNo: string
  actualPrice: number
  quantity: number
}

export type ContractPriceLookup = Map<string, number>

export interface AnalyzedLine extends VarianceResult {
  line: InvoiceLineForVariance
  contractPrice: number
}

export interface VarianceAnalysis {
  totalLines: number
  overchargeTotal: number
  underchargeTotal: number
  bySeverity: Record<VarianceSeverity, number>
  lines: AnalyzedLine[]
}

export const PRICE_VARIANCE_REVIEW_PCT = 2

export const PRICE_VARIANCE_VIOLATION_PCT = 5

export function severityFor(absVariancePercent: number): VarianceSeverity {
  if (absVariancePercent <= PRICE_VARIANCE_REVIEW_PCT) return "acceptable"
  if (absVariancePercent <= PRICE_VARIANCE_VIOLATION_PCT) return "warning"
  return "critical"
}

export function calculatePriceVariance(
  actualPrice: number,
  contractPrice: number,
  quantity: number,
): VarianceResult {
  if (contractPrice <= 0) {
    return {
      variancePercent: 0,
      direction: "at_price",
      severity: "acceptable",
      dollarImpact: 0,
    }
  }

  const variancePercent = ((actualPrice - contractPrice) / contractPrice) * 100
  const abs = Math.abs(variancePercent)
  const direction: VarianceDirection =
    variancePercent > 0
      ? "overcharge"
      : variancePercent < 0
        ? "undercharge"
        : "at_price"
  const dollarImpact = (actualPrice - contractPrice) * quantity

  return {
    variancePercent,
    direction,
    severity: severityFor(abs),
    dollarImpact,
  }
}

export function analyzePriceDiscrepancies(
  lines: InvoiceLineForVariance[],
  priceLookup: ContractPriceLookup,
): VarianceAnalysis {
  const analyzed: AnalyzedLine[] = []
  const bySeverity: Record<VarianceSeverity, number> = {
    acceptable: 0,
    warning: 0,
    critical: 0,
  }
  let overchargeTotal = 0
  let underchargeTotal = 0

  for (const line of lines) {
    const key = `${line.contractId}::${line.vendorItemNo}`
    const contractPrice = priceLookup.get(key)
    if (contractPrice === undefined) continue

    const variance = calculatePriceVariance(
      line.actualPrice,
      contractPrice,
      line.quantity,
    )
    analyzed.push({ ...variance, line, contractPrice })

    bySeverity[variance.severity]++
    if (variance.direction === "overcharge") {
      overchargeTotal += variance.dollarImpact
    } else if (variance.direction === "undercharge") {
      underchargeTotal += variance.dollarImpact
    }
  }

  return {
    totalLines: analyzed.length,
    overchargeTotal,
    underchargeTotal,
    bySeverity,
    lines: analyzed,
  }
}
