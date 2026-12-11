import type { Prisma } from "@/lib/generated/prisma/client"
import { prisma } from "@/lib/db"
import { contractTaggedSpendWhere } from "@/lib/contracts/accrual-spend-filter"
import {
  cogFacilityWhere,
  contractAccrualFacilityIds,
} from "@/lib/contracts/contract-facility-scope"
import { computeRebateFromPrismaTiers } from "@/lib/rebates/calculate"
import {
  addMonthsUTC,
  evaluationWidthMonths,
} from "@/lib/contracts/recompute/accrual-windows"

export const PERIODS_CONTRACT_SELECT = {
  id: true,
  vendorId: true,
  additionalVendorIds: true,
  facilityId: true,
  effectiveDate: true,
  expirationDate: true,
  contractFacilities: { select: { facilityId: true } },
  terms: {
    select: {
      evaluationPeriod: true,
      effectiveStart: true,
      appliesTo: true,
      categories: true,
      tiers: { orderBy: { tierNumber: "asc" as const } },
    },
    orderBy: { createdAt: "asc" as const },
  },
} as const

export type PeriodsContract = Prisma.ContractGetPayload<{
  select: typeof PERIODS_CONTRACT_SELECT
}>

export interface SyntheticPeriodWindow {
  start: Date
  end: Date
}

export interface MonthSlice {
  key: string
  start: Date
  end: Date
}

const DAY_MS = 86_400_000

function startOfUtcDay(d: Date): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()))
}

function monthKey(d: Date): string {
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`
}

export function monthSlicesBetween(start: Date, end: Date): MonthSlice[] {
  const from = startOfUtcDay(start)
  const to = startOfUtcDay(end)
  if (to < from) return []
  const slices: MonthSlice[] = []
  let cursor = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), 1))
  while (cursor <= to) {
    const monthEnd = new Date(
      Date.UTC(cursor.getUTCFullYear(), cursor.getUTCMonth() + 1, 0),
    )
    slices.push({
      key: monthKey(cursor),
      start: cursor < from ? from : cursor,
      end: monthEnd > to ? to : monthEnd,
    })
    cursor = new Date(
      Date.UTC(cursor.getUTCFullYear(), cursor.getUTCMonth() + 1, 1),
    )
  }
  return slices
}

export function syntheticPeriodRange(
  contract: Pick<PeriodsContract, "effectiveDate" | "expirationDate">,
  window: SyntheticPeriodWindow | undefined,
  now: Date = new Date(),
): { start: Date; end: Date } | null {
  const effective = startOfUtcDay(new Date(contract.effectiveDate))
  const expiration = startOfUtcDay(new Date(contract.expirationDate))
  const windowStart = window ? startOfUtcDay(window.start) : effective
  const windowEnd = startOfUtcDay(window ? window.end : now)
  const start = windowStart > effective ? windowStart : effective
  const end = windowEnd < expiration ? windowEnd : expiration
  return end < start ? null : { start, end }
}

export function reportWindowRange(
  window: SyntheticPeriodWindow,
): { start: Date; end: Date } | null {
  const start = startOfUtcDay(window.start)
  const end = startOfUtcDay(window.end)
  return end < start ? null : { start, end }
}

export function evaluationPeriodStartFor(
  month: Date,
  anchor: Date,
  evaluationPeriod: string | null | undefined,
): Date {
  const anchorMonth = new Date(
    Date.UTC(anchor.getUTCFullYear(), anchor.getUTCMonth(), 1),
  )
  if (evaluationPeriod === "lifetime") return anchorMonth
  const width = evaluationWidthMonths(evaluationPeriod)
  const elapsed =
    (month.getUTCFullYear() - anchorMonth.getUTCFullYear()) * 12 +
    (month.getUTCMonth() - anchorMonth.getUTCMonth())
  return addMonthsUTC(anchorMonth, Math.floor(elapsed / width) * width)
}

export interface MonthlySpendInput {
  transactionDate: Date | null
  extendedPrice: { toString(): string } | number | null
}

export function bucketSpendByMonth(
  slices: readonly MonthSlice[],
  rows: readonly MonthlySpendInput[],
): number[] {
  const index = new Map(slices.map((s, i) => [s.key, i]))
  const totals = slices.map(() => 0)
  for (const row of rows) {
    if (!row.transactionDate) continue
    const i = index.get(monthKey(new Date(row.transactionDate)))
    if (i === undefined) continue
    totals[i] += Number(row.extendedPrice ?? 0)
  }
  return totals
}

export async function computeSyntheticContractPeriods(
  contract: PeriodsContract,
  callerFacilityId: string,
  window?: SyntheticPeriodWindow,
) {
  const range = window
    ? reportWindowRange(window)
    : syntheticPeriodRange(contract, window)
  if (!range) return []

  const facilityScope = cogFacilityWhere(
    contractAccrualFacilityIds(contract, callerFacilityId),
  )
  const matchedWhere: Prisma.COGRecordWhereInput = {
    ...contractTaggedSpendWhere(contract.id),
    ...facilityScope,
  }
  const effective = startOfUtcDay(new Date(contract.effectiveDate))
  const rangeEndExclusive = new Date(range.end.getTime() + DAY_MS)
  const term = contract.terms[0]
  const evaluationPeriod = term?.evaluationPeriod ?? "annual"
  const termStart = term?.effectiveStart
    ? startOfUtcDay(new Date(term.effectiveStart))
    : effective
  const anchor = termStart > effective ? termStart : effective
  const firstPeriodStart = evaluationPeriodStartFor(range.start, anchor, evaluationPeriod)
  const seedStart = firstPeriodStart > effective ? firstPeriodStart : effective

  const [cogRows, prior] = await Promise.all([
    prisma.cOGRecord.findMany({
      where: {
        ...matchedWhere,
        transactionDate: { gte: range.start, lt: rangeEndExclusive },
      },
      select: { transactionDate: true, extendedPrice: true },
    }),
    range.start > seedStart
      ? prisma.cOGRecord.aggregate({
          where: {
            ...matchedWhere,
            transactionDate: { gte: seedStart, lt: range.start },
          },
          _sum: { extendedPrice: true },
        })
      : Promise.resolve(null),
  ])

  if (
    !window &&
    cogRows.length === 0 &&
    Number(prior?._sum.extendedPrice ?? 0) === 0
  ) {
    return []
  }

  const allSlices = monthSlicesBetween(range.start, range.end)
  const allSpend = bucketSpendByMonth(allSlices, cogRows)
  const firstActive = window ? 0 : Math.max(0, allSpend.findIndex((v) => v !== 0))
  const slices = allSlices.slice(firstActive)
  const spendByMonth = allSpend.slice(firstActive)

  const tiers = term?.tiers ?? []
  let cumulative = Number(prior?._sum.extendedPrice ?? 0)
  let currentPeriodStart = firstPeriodStart.getTime()
  const synthetic = slices.map((slice, idx) => {
    const spend = spendByMonth[idx]
    const periodStart = evaluationPeriodStartFor(slice.start, anchor, evaluationPeriod).getTime()
    if (periodStart !== currentPeriodStart) {
      cumulative = 0
      currentPeriodStart = periodStart
    }
    cumulative += spend
    const tierSpend = cumulative
    const tierAchieved = computeRebateFromPrismaTiers(tierSpend, tiers).tierAchieved

    return {
      id: `synthetic-${contract.id}-${slice.key}`,
      contractId: contract.id,
      facilityId: contract.facilityId ?? callerFacilityId,
      periodStart: slice.start,
      periodEnd: slice.end,
      totalSpend: spend,
      totalVolume: 0,
      rebateEarned: 0,
      rebateCollected: 0,
      paymentExpected: 0,
      paymentActual: 0,
      balanceExpected: 0,
      balanceActual: 0,
      tierAchieved,
      createdAt: new Date(),
      updatedAt: new Date(),
      _synthetic: true as const,
      _periodIndex: idx,
    }
  })

  return synthetic.reverse()
}
