import type { AmortizationEntry } from "@/lib/rebates/engine/types"
import {
  monthsPerPeriod,
  type Cadence,
} from "@/lib/contracts/capital-schedule-aggregate"

export interface CustomScheduleRow {
  periodNumber: number
  amortizationDue: number
}

export function normalizeCustomScheduleRows(
  rows: readonly CustomScheduleRow[],
): CustomScheduleRow[] {
  const byPeriod = new Map<number, number>()
  for (const r of rows) byPeriod.set(r.periodNumber, r.amortizationDue)
  return [...byPeriod.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([periodNumber, amortizationDue]) => ({ periodNumber, amortizationDue }))
}

export function customScheduleProblem(rows: readonly CustomScheduleRow[]): string | null {
  if (rows.length === 0) return "Enter at least one period amount."
  const seen = new Set<number>()
  for (const r of rows) {
    if (!Number.isInteger(r.periodNumber) || r.periodNumber < 1) {
      return "Period numbers start at 1."
    }
    if (seen.has(r.periodNumber)) return `Period ${r.periodNumber} is listed twice.`
    seen.add(r.periodNumber)
    if (!Number.isFinite(r.amortizationDue) || r.amortizationDue < 0) {
      return `Period ${r.periodNumber} needs an amount of zero or more.`
    }
  }
  const max = Math.max(...seen)
  if (seen.size !== max) return `The schedule skips a period between 1 and ${max}.`
  return null
}

export function buildCustomAmortizationEntries(input: {
  financedPrincipal: number
  annualInterestRate: number
  cadence: Cadence
  rows: readonly CustomScheduleRow[]
}): AmortizationEntry[] {
  const rows = normalizeCustomScheduleRows(input.rows)
  const ratePerPeriod = (input.annualInterestRate * monthsPerPeriod(input.cadence)) / 12
  let opening = Math.max(0, input.financedPrincipal)
  const entries: AmortizationEntry[] = []
  for (const row of rows) {
    const interestCharge = opening * ratePerPeriod
    const principalDue = row.amortizationDue - interestCharge
    const closingBalance = opening - principalDue
    entries.push({
      periodNumber: row.periodNumber,
      openingBalance: opening,
      interestCharge,
      principalDue,
      amortizationDue: row.amortizationDue,
      closingBalance,
    })
    opening = closingBalance
  }
  return entries
}

export function customScheduleCadence(
  lineItems: ReadonlyArray<{ paymentCadence: Cadence }>,
): Cadence {
  return lineItems[0]?.paymentCadence ?? "monthly"
}

export function customScheduleBalanceTolerance(financedPrincipal: number): number {
  return Math.max(1, financedPrincipal * 0.0005)
}

export function customScheduleBalanceProblem(
  entries: readonly AmortizationEntry[],
  financedPrincipal: number,
  options: { annualInterestRate?: number | null } = {},
): string | null {
  const last = entries[entries.length - 1]
  if (!last) return null
  const closing = last.closingBalance
  if (Math.abs(closing) <= customScheduleBalanceTolerance(financedPrincipal)) return null
  const money = (n: number) =>
    Math.abs(n).toLocaleString("en-US", { style: "currency", currency: "USD" })
  if (closing > 0) {
    return `The amounts leave ${money(closing)} of the ${money(financedPrincipal)} financed amount unpaid after period ${last.periodNumber}. Raise the amounts, add periods, or correct the financed amount or interest rate.`
  }
  const rateGiven = "annualInterestRate" in options
  if (rateGiven && !((options.annualInterestRate ?? 0) > 0)) {
    return `The amounts pay ${money(closing)} more than the ${money(financedPrincipal)} financed amount by period ${last.periodNumber}, and no interest rate is set. If the extra ${money(closing)} is interest, enter the interest rate on the capital item so the schedule pays off the financed amount; otherwise lower the amounts or correct the financed amount.`
  }
  return `The amounts pay ${money(closing)} more than the ${money(financedPrincipal)} financed amount by period ${last.periodNumber}. Lower the amounts or correct the financed amount or interest rate.`
}

export interface CapitalScheduleItemInput {
  contractTotal: number
  initialSales: number
  interestRate: number
  paymentCadence: Cadence
  paymentType: "fixed" | "variable"
  customRows?: readonly CustomScheduleRow[] | null
}

export function capitalItemsScheduleProblem(
  items: readonly CapitalScheduleItemInput[],
): string | null {
  if (items.length !== 1) return null
  const item = items[0]!
  if (item.paymentType !== "variable" || !item.customRows || item.customRows.length === 0) {
    return null
  }
  const problem = customScheduleProblem(item.customRows)
  if (problem) return problem
  const financedPrincipal = Math.max(0, item.contractTotal - item.initialSales)
  if (!(financedPrincipal > 0)) {
    return "Per-period amounts need a financed amount above zero. Enter the equipment total, less any down payment, on the capital item."
  }
  const entries = buildCustomAmortizationEntries({
    financedPrincipal,
    annualInterestRate: item.interestRate,
    cadence: item.paymentCadence,
    rows: item.customRows,
  })
  return customScheduleBalanceProblem(entries, financedPrincipal, {
    annualInterestRate: item.interestRate,
  })
}
