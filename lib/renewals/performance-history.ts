export interface ContractPeriodRow {
  periodStart: Date
  periodEnd: Date
  totalSpend: number
  compliance: number | null
}

export interface RebateAccrualRow {
  periodStart: Date
  periodEnd: Date
  rebateEarned: number
}

export interface PerformanceHistoryRow {
  year: number
  spend: number
  rebate: number
  compliance: number | null
}

interface YearAccumulator {
  spend: number
  rebate: number
  complianceSum: number
  complianceCount: number
}

function emptyAccumulator(): YearAccumulator {
  return { spend: 0, rebate: 0, complianceSum: 0, complianceCount: 0 }
}

export function buildRealPerformanceHistory(input: {
  periods: ContractPeriodRow[]
  accruals: RebateAccrualRow[]
}): PerformanceHistoryRow[] {
  const byYear = new Map<number, YearAccumulator>()

  for (const period of input.periods) {
    const year = period.periodStart.getUTCFullYear()
    const acc = byYear.get(year) ?? emptyAccumulator()
    acc.spend += period.totalSpend
    if (period.compliance !== null) {
      acc.complianceSum += period.compliance
      acc.complianceCount += 1
    }
    byYear.set(year, acc)
  }

  for (const accrual of input.accruals) {
    const year = accrual.periodStart.getUTCFullYear()
    const acc = byYear.get(year) ?? emptyAccumulator()
    acc.rebate += accrual.rebateEarned
    byYear.set(year, acc)
  }

  const rows: PerformanceHistoryRow[] = []
  for (const [year, acc] of byYear) {
    rows.push({
      year,
      spend: acc.spend,
      rebate: acc.rebate,
      compliance:
        acc.complianceCount === 0
          ? null
          : acc.complianceSum / acc.complianceCount,
    })
  }

  rows.sort((a, b) => a.year - b.year)
  return rows
}
