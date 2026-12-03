import { sumCollectedRebatesInWindow } from "@/lib/contracts/rebate-collected-filter"
import {
  isRebateEarnedInWindow,
  sumEarnedRebatesInWindow,
} from "@/lib/contracts/rebate-earned-filter"
import { sumOutstandingRebates } from "@/lib/contracts/rebate-outstanding"
import { displayContractNumber } from "@/lib/contracts/contract-number"
import { reportAsOf, withBucketedRebates } from "@/lib/reports/rebate-period-buckets"

export interface ReportPeriodRow {
  id: string
  periodStart: string
  periodEnd: string
  totalSpend: number
  totalVolume: number
  rebateEarned: number
  rebateCollected: number
  paymentExpected: number
  paymentActual: number
  tierAchieved: number | null
}

export interface PeriodRowInput {
  id: string
  periodStart: Date
  periodEnd: Date
  totalSpend: { toString(): string } | number
  totalVolume: number
  rebateEarned: { toString(): string } | number
  rebateCollected: { toString(): string } | number
  paymentExpected: { toString(): string } | number
  paymentActual: { toString(): string } | number
  tierAchieved: number | null
}

export interface SyntheticPeriod {
  id: string
  periodStart: Date
  periodEnd: Date
  totalSpend: number
  rebateEarned: number
  tierAchieved: number | null
}

export interface RebateRowInput {
  payPeriodEnd: Date
  rebateEarned: { toString(): string } | number | string | null | undefined
  collectionDate: Date | string | null | undefined
  rebateCollected:
    | { toString(): string }
    | number
    | string
    | null
    | undefined
}

export interface ReportDataContract {
  id: string
  name: string
  contractNumber: string | null
  contractType: string
  effectiveDate: Date
  expirationDate: Date
  totalValue: { toString(): string } | number
  vendor: { id: string; name: string }
  periods: PeriodRowInput[]
  rebates: RebateRowInput[]
}

export interface CapitalBalance {
  capitalCost: number
  paidToDate: number
  remainingBalance: number
}

export interface ReportDataRow {
  id: string
  name: string
  contractNumber: string | null
  vendor: string
  vendorId: string
  contractType: string
  effectiveDate: string
  expirationDate: string
  totalValue: number
  rebateEarnedCanonical: number
  rebateCollectedCanonical: number
  rebateOutstandingCanonical: number
  marginCanonical: number
  capitalCost: number | null
  capitalPaidToDate: number | null
  capitalRemainingBalance: number | null
  periods: ReportPeriodRow[]
}

export async function buildReportDataRows<T extends ReportDataContract>(input: {
  contracts: T[]
  windowStart: Date
  windowEnd: Date
  computeSynthetic: (contract: T) => Promise<SyntheticPeriod[] | null>
  resolveCapital: (contract: T) => Promise<CapitalBalance | null>
  now?: Date
}): Promise<ReportDataRow[]> {
  const { contracts, windowStart, windowEnd, computeSynthetic, resolveCapital } =
    input
  const asOf = reportAsOf(windowEnd, input.now)
  const windowEndOfDay = new Date(
    Date.UTC(
      windowEnd.getUTCFullYear(),
      windowEnd.getUTCMonth(),
      windowEnd.getUTCDate(),
    ) +
      86_400_000 -
      1,
  )

  return Promise.all(
    contracts.map(async (c) => {
      const rebateEarnedCanonical = sumEarnedRebatesInWindow(
        c.rebates,
        windowStart,
        asOf,
      )
      const rebatesEarnedInWindow = c.rebates.filter((r) =>
        isRebateEarnedInWindow(r, windowStart, asOf),
      )
      const paymentActualSum = c.periods.reduce(
        (s, p) => s + Number(p.paymentActual),
        0,
      )

      const spendPeriods = c.periods.filter(
        (p) =>
          !(
            Number(p.totalSpend) === 0 &&
            Number(p.rebateEarned) === 0 &&
            Number(p.paymentActual) > 0
          ),
      )
      let periodRows: ReportPeriodRow[] = []
      if (spendPeriods.length > 0) {
        periodRows = spendPeriods.map((p) => ({
          id: p.id,
          periodStart: p.periodStart.toISOString(),
          periodEnd: p.periodEnd.toISOString(),
          totalSpend: Number(p.totalSpend),
          totalVolume: p.totalVolume,
          rebateEarned: 0,
          rebateCollected: 0,
          paymentExpected: Number(p.paymentExpected),
          paymentActual: Number(p.paymentActual),
          tierAchieved: p.tierAchieved,
        }))
      } else {
        const synthetic = await computeSynthetic(c)
        if (synthetic) {
          periodRows = synthetic
            .filter(
              (p) => p.periodStart >= windowStart && p.periodEnd <= windowEnd,
            )
            .map((p) => ({
              id: p.id,
              periodStart: p.periodStart.toISOString(),
              periodEnd: p.periodEnd.toISOString(),
              totalSpend: p.totalSpend,
              totalVolume: 0,
              rebateEarned: 0,
              rebateCollected: 0,
              paymentExpected: 0,
              paymentActual: 0,
              tierAchieved: p.tierAchieved,
            }))
        }
      }

      periodRows = withBucketedRebates(periodRows, c.rebates, asOf)

      let capitalCost: number | null = null
      let capitalPaidToDate: number | null = null
      let capitalRemainingBalance: number | null = null
      if (c.contractType === "capital" || c.contractType === "tie_in") {
        const bal = await resolveCapital(c).catch(() => null)
        if (bal && bal.capitalCost > 0) {
          capitalCost = bal.capitalCost
          capitalPaidToDate = bal.paidToDate
          capitalRemainingBalance = bal.remainingBalance
        }
      }

      return {
        id: c.id,
        name: c.name,
        contractNumber: displayContractNumber(c),
        vendor: c.vendor.name,
        vendorId: c.vendor.id,
        contractType: c.contractType,
        effectiveDate: c.effectiveDate.toISOString(),
        expirationDate: c.expirationDate.toISOString(),
        totalValue: Number(c.totalValue),
        rebateEarnedCanonical,
        rebateCollectedCanonical: sumCollectedRebatesInWindow(
          c.rebates,
          windowStart,
          windowEndOfDay,
        ),
        rebateOutstandingCanonical: sumOutstandingRebates(
          rebatesEarnedInWindow,
          asOf,
        ),
        marginCanonical: rebateEarnedCanonical - paymentActualSum,
        capitalCost,
        capitalPaidToDate,
        capitalRemainingBalance,
        periods: periodRows,
      }
    }),
  )
}
