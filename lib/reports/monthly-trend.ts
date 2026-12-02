export interface SpendRecord {
  transactionDate: Date
  extendedPrice: number
}

export interface RebateRecord {
  periodEndDate: Date
  rebateEarned: number
}

export interface MonthlyTrendPoint {
  month: string
  spend: number
  rebate: number
}

function monthKey(date: Date): string {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`
}

export function buildMonthlySpendRebateTrend(
  spend: SpendRecord[],
  rebates: RebateRecord[],
  options?: {
    months?: number
    referenceDate?: Date
  },
): MonthlyTrendPoint[] {
  const months = options?.months ?? 12
  const ref = options?.referenceDate ?? new Date()

  const windowKeys: string[] = []
  const cursor = new Date(
    Date.UTC(ref.getUTCFullYear(), ref.getUTCMonth() - (months - 1), 1),
  )
  for (let i = 0; i < months; i++) {
    windowKeys.push(monthKey(cursor))
    cursor.setUTCMonth(cursor.getUTCMonth() + 1)
  }

  const inWindow = new Set(windowKeys)

  const spendByMonth = new Map<string, number>()
  for (const s of spend) {
    const key = monthKey(s.transactionDate)
    if (!inWindow.has(key)) continue
    spendByMonth.set(key, (spendByMonth.get(key) ?? 0) + s.extendedPrice)
  }

  const rebateByMonth = new Map<string, number>()
  for (const r of rebates) {
    const key = monthKey(r.periodEndDate)
    if (!inWindow.has(key)) continue
    rebateByMonth.set(key, (rebateByMonth.get(key) ?? 0) + r.rebateEarned)
  }

  return windowKeys.map((k) => ({
    month: k,
    spend: spendByMonth.get(k) ?? 0,
    rebate: rebateByMonth.get(k) ?? 0,
  }))
}
