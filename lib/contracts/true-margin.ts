export interface ProcedureSpend {
  procedureId: string
  vendorSpend: number
}

export interface MarginCosts {
  revenue: number
  costs: number
}

export interface MarginResult {
  standardMargin: number
  trueMargin: number
  rebateContribution: number
  standardMarginPercent: number | null
  trueMarginPercent: number | null
}

export function allocateRebatesToProcedures(
  procedures: ProcedureSpend[],
  totalVendorSpend: number,
  totalRebate: number,
): Map<string, number> {
  const result = new Map<string, number>()

  if (procedures.length === 0) return result
  if (totalVendorSpend <= 0 || totalRebate <= 0) {
    for (const p of procedures) result.set(p.procedureId, 0)
    return result
  }

  for (const p of procedures) {
    const share = p.vendorSpend / totalVendorSpend
    result.set(p.procedureId, totalRebate * share)
  }
  return result
}

export function calculateMargins(
  pnl: MarginCosts,
  rebateAllocation: number,
): MarginResult {
  const standardMargin = pnl.revenue - pnl.costs
  const trueMargin = standardMargin + rebateAllocation

  const standardMarginPercent =
    pnl.revenue > 0 ? (standardMargin / pnl.revenue) * 100 : null
  const trueMarginPercent =
    pnl.revenue > 0 ? (trueMargin / pnl.revenue) * 100 : null

  return {
    standardMargin,
    trueMargin,
    rebateContribution: rebateAllocation,
    standardMarginPercent,
    trueMarginPercent,
  }
}
