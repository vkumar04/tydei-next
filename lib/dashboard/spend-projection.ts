export interface MonthlySpendObservation {
  month: string
  spend: number
}

export interface SpendProjection {
  projectedAnnualSpend: number
  trailing3MonthAvg: number
  currentMonthToDate: number
  remainingDaysInMonth: number
  remainingMonthsInYear: number
  trend: "UP" | "DOWN" | "FLAT"
}

export interface SpendProjectionInput {
  history: MonthlySpendObservation[]
  currentMonthToDate: number
  referenceDate?: Date
}

function toYearMonth(d: Date): string {
  const year = d.getUTCFullYear().toString().padStart(4, "0")
  const month = (d.getUTCMonth() + 1).toString().padStart(2, "0")
  return `${year}-${month}`
}

function meanOf(values: number[]): number {
  if (values.length === 0) return 0
  let sum = 0
  for (const v of values) sum += v
  return sum / values.length
}

export function projectAnnualSpend(
  input: SpendProjectionInput,
): SpendProjection {
  const { history, currentMonthToDate, referenceDate = new Date() } = input

  const currentYearMonth = toYearMonth(referenceDate)
  const currentYear = referenceDate.getUTCFullYear()

  const sorted = [...history].sort((a, b) => a.month.localeCompare(b.month))
  const fullMonths = sorted.filter((o) => o.month !== currentYearMonth)

  const lastThree = fullMonths.slice(-3).map((o) => o.spend)
  const priorThree = fullMonths.slice(-6, -3).map((o) => o.spend)

  const trailing3MonthAvg = meanOf(lastThree)
  const prior3MonthAvg = meanOf(priorThree)

  let trend: SpendProjection["trend"] = "FLAT"
  if (prior3MonthAvg !== 0) {
    const deltaPct = ((trailing3MonthAvg - prior3MonthAvg) / prior3MonthAvg) * 100
    if (deltaPct > 5) trend = "UP"
    else if (deltaPct < -5) trend = "DOWN"
    else trend = "FLAT"
  }

  const remainingMonthsInYear = Math.max(
    0,
    12 - referenceDate.getUTCMonth() - 1,
  )

  const daysInMonth = new Date(
    Date.UTC(currentYear, referenceDate.getUTCMonth() + 1, 0),
  ).getUTCDate()
  const remainingDaysInMonth = Math.max(0, daysInMonth - referenceDate.getUTCDate())
  const restOfCurrentMonth = (remainingDaysInMonth / daysInMonth) * trailing3MonthAvg

  const yearPrefix = `${currentYear.toString().padStart(4, "0")}-`
  const fullMonthsThisYearSpend = fullMonths
    .filter((o) => o.month.startsWith(yearPrefix))
    .reduce((sum, o) => sum + o.spend, 0)

  const projectedAnnualSpend =
    fullMonthsThisYearSpend +
    currentMonthToDate +
    restOfCurrentMonth +
    remainingMonthsInYear * trailing3MonthAvg

  return {
    projectedAnnualSpend,
    trailing3MonthAvg,
    currentMonthToDate,
    remainingDaysInMonth,
    remainingMonthsInYear,
    trend,
  }
}
