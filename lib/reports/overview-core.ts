import {
  computeContractLifecycleDistribution,
  type ContractForLifecycle,
  type LifecycleDistribution,
} from "@/lib/reports/lifecycle"
import {
  buildMonthlySpendRebateTrend,
  type MonthlyTrendPoint,
  type SpendRecord,
  type RebateRecord,
} from "@/lib/reports/monthly-trend"
import {
  splitEarnedRebatesLifetime,
  type CapitalApplicationContract,
  type CapitalShare,
  type RebateCapitalSplit,
} from "@/lib/contracts/rebate-capital-filter"

export interface ReportsOverviewPayload {
  lifecycle: LifecycleDistribution
  monthlyTrend: MonthlyTrendPoint[]
  stats: {
    totalContracts: number
    totalValue: number
    totalRebates: number
    rebateSplit: RebateCapitalSplit
  }
}

export interface OverviewContractRow {
  status: string
  expirationDate: Date | null
  totalValue: { toString(): string } | number | string | null | undefined
}

export interface OverviewCogRow {
  transactionDate: Date
  extendedPrice: { toString(): string } | number | string | null | undefined
}

export interface OverviewRebateRow {
  payPeriodEnd: Date
  rebateEarned: { toString(): string } | number | string | null | undefined
  contract?: CapitalApplicationContract | null
  capitalShare?: CapitalShare
}

export function buildReportOverview(input: {
  contractRows: OverviewContractRow[]
  cogRows: OverviewCogRow[]
  rebateRows: OverviewRebateRow[]
  referenceDate: Date
}): ReportsOverviewPayload {
  const { contractRows, cogRows, rebateRows, referenceDate } = input

  const lifecycleInput: ContractForLifecycle[] = contractRows.map((c) => ({
    status: c.status as ContractForLifecycle["status"],
    expirationDate: c.expirationDate ?? null,
  }))
  const lifecycle = computeContractLifecycleDistribution(
    lifecycleInput,
    referenceDate,
  )

  const totalContracts = contractRows.length
  const totalValue = contractRows.reduce(
    (sum, c) => sum + Number(c.totalValue ?? 0),
    0,
  )

  const spend: SpendRecord[] = cogRows.map((r) => ({
    transactionDate: r.transactionDate,
    extendedPrice: Number(r.extendedPrice ?? 0),
  }))

  const rebates: RebateRecord[] = rebateRows.map((r) => ({
    periodEndDate: r.payPeriodEnd,
    rebateEarned: Number(r.rebateEarned ?? 0),
  }))

  const monthlyTrend = buildMonthlySpendRebateTrend(spend, rebates, {
    referenceDate,
  })

  const rebateSplit = splitEarnedRebatesLifetime(
    rebateRows.map((r) => ({
      payPeriodEnd: r.payPeriodEnd,
      rebateEarned: r.rebateEarned,
      contract: r.contract ?? null,
      capitalShare: r.capitalShare,
    })),
    referenceDate,
  )
  const totalRebates = rebateSplit.total

  return {
    lifecycle,
    monthlyTrend,
    stats: {
      totalContracts,
      totalValue,
      totalRebates,
      rebateSplit,
    },
  }
}
