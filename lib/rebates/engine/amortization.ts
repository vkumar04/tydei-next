import type { AmortizationEntry } from "./types"

export interface AmortizationScheduleConfig {
  capitalCost: number
  interestRate: number
  termMonths: number
  period: "monthly" | "quarterly" | "semi_annual" | "annual"
}

function periodsPerYear(period: AmortizationScheduleConfig["period"]): number {
  switch (period) {
    case "monthly":
      return 12
    case "quarterly":
      return 4
    case "semi_annual":
      return 2
    case "annual":
      return 1
    default: {
      const _never: never = period
      void _never
      return 12
    }
  }
}

function totalPeriods(
  termMonths: number,
  period: AmortizationScheduleConfig["period"],
): number {
  switch (period) {
    case "monthly":
      return termMonths
    case "quarterly":
      return Math.ceil(termMonths / 3)
    case "semi_annual":
      return Math.ceil(termMonths / 6)
    case "annual":
      return Math.ceil(termMonths / 12)
    default: {
      const _never: never = period
      void _never
      return termMonths
    }
  }
}

export function buildTieInAmortizationSchedule(
  config: AmortizationScheduleConfig,
): AmortizationEntry[] {
  const { capitalCost, interestRate, termMonths, period } = config
  const n = totalPeriods(termMonths, period)

  if (n <= 0 || capitalCost <= 0) {
    return []
  }

  const r = interestRate / periodsPerYear(period)

  const pmt =
    r === 0
      ? capitalCost / n
      : (capitalCost * (r * Math.pow(1 + r, n))) / (Math.pow(1 + r, n) - 1)

  const schedule: AmortizationEntry[] = []
  let openingBalance = capitalCost

  for (let i = 1; i <= n; i += 1) {
    const interestCharge = openingBalance * r
    const principalDue = pmt - interestCharge
    const amortizationDue = pmt
    const closingBalance = openingBalance - principalDue

    schedule.push({
      periodNumber: i,
      openingBalance,
      interestCharge,
      principalDue,
      amortizationDue,
      closingBalance,
    })

    openingBalance = closingBalance
  }

  return schedule
}
