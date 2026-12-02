export interface PeriodDefinition {
  id: string
  periodNumber: number
  periodStart: Date
  periodEnd: Date
}

export interface PurchaseForAggregation {
  transactionDate: Date
  extendedPrice: number
  quantity: number
  cptCode?: string | null
  caseId?: string | null
}

export interface AggregatedPeriod {
  periodId: string
  periodNumber: number
  periodStart: Date
  periodEnd: Date
  totalSpend: number
  totalQuantity: number
  uniqueCptOccurrences: number
  purchaseCount: number
}

interface PeriodAccumulator {
  def: PeriodDefinition
  totalSpend: number
  totalQuantity: number
  purchaseCount: number
  cptKeys: Set<string>
}

export function aggregatePurchasesByPeriod(input: {
  periods: readonly PeriodDefinition[]
  purchases: readonly PurchaseForAggregation[]
}): AggregatedPeriod[] {
  const accumulators: PeriodAccumulator[] = input.periods.map((def) => ({
    def,
    totalSpend: 0,
    totalQuantity: 0,
    purchaseCount: 0,
    cptKeys: new Set<string>(),
  }))

  for (const purchase of input.purchases) {
    const bucket = findBucket(accumulators, purchase.transactionDate)
    if (bucket === null) continue

    bucket.totalSpend += purchase.extendedPrice
    bucket.totalQuantity += purchase.quantity
    bucket.purchaseCount += 1

    const cpt = purchase.cptCode
    if (cpt !== null && cpt !== undefined && cpt !== "") {
      const anchor =
        purchase.caseId !== null && purchase.caseId !== undefined && purchase.caseId !== ""
          ? `case:${purchase.caseId}`
          : `date:${isoDay(purchase.transactionDate)}`
      bucket.cptKeys.add(`${anchor}|${cpt}`)
    }
  }

  return accumulators.map((a) => ({
    periodId: a.def.id,
    periodNumber: a.def.periodNumber,
    periodStart: a.def.periodStart,
    periodEnd: a.def.periodEnd,
    totalSpend: a.totalSpend,
    totalQuantity: a.totalQuantity,
    uniqueCptOccurrences: a.cptKeys.size,
    purchaseCount: a.purchaseCount,
  }))
}

function findBucket(
  accumulators: readonly PeriodAccumulator[],
  d: Date,
): PeriodAccumulator | null {
  const t = d.getTime()
  for (const a of accumulators) {
    if (t >= a.def.periodStart.getTime() && t <= a.def.periodEnd.getTime()) {
      return a
    }
  }
  return null
}

function isoDay(d: Date): string {
  const yyyy = d.getUTCFullYear().toString().padStart(4, "0")
  const mm = (d.getUTCMonth() + 1).toString().padStart(2, "0")
  const dd = d.getUTCDate().toString().padStart(2, "0")
  return `${yyyy}-${mm}-${dd}`
}
