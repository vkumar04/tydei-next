"use server"

import { prisma } from "@/lib/db"
import { cacheLife, cacheTag } from "next/cache"
import { facilityAnalyticsTag } from "@/lib/actions/analytics/_cached"
import { floorToHour } from "@/lib/dates/floor-to-hour"
import { requireFacility } from "@/lib/actions/auth"
import { contractsOwnedByFacility } from "@/lib/actions/contracts-auth"
import {
  computeContractLifecycleDistribution,
  type LifecycleDistribution,
} from "@/lib/reports/lifecycle"
import {
  buildMonthlySpendRebateTrend,
  type MonthlyTrendPoint,
} from "@/lib/reports/monthly-trend"
import { serialize } from "@/lib/serialize"
import {
  completeMonthSpendTrend,
  type CompleteMonthSpendTrend,
} from "@/lib/cog/analytics"

export interface DashboardChartsPayload {
  lifecycle: LifecycleDistribution
  monthlyTrend: MonthlyTrendPoint[]
  spendTrend: CompleteMonthSpendTrend
}

export async function getDashboardCharts(options?: {
  months?: number
  referenceDate?: Date
}): Promise<DashboardChartsPayload> {
  const { facility } = await requireFacility()
  const referenceDate = options?.referenceDate ?? floorToHour(new Date())
  const months = options?.months ?? 12
  return computeDashboardCharts(facility.id, months, referenceDate)
}

async function computeDashboardCharts(
  facilityId: string,
  months: number,
  referenceDate: Date,
): Promise<DashboardChartsPayload> {
  "use cache"
  cacheTag(facilityAnalyticsTag(facilityId))
  cacheLife("minutes")

  const windowStart = new Date(
    Date.UTC(
      referenceDate.getUTCFullYear(),
      referenceDate.getUTCMonth() - (months - 1),
      1,
    ),
  )

  const [contracts, cogRecords, rebates] = await Promise.all([
    prisma.contract.findMany({
      where: contractsOwnedByFacility(facilityId),
      select: {
        status: true,
        effectiveDate: true,
        expirationDate: true,
      },
    }),
    prisma.cOGRecord.findMany({
      where: {
        facilityId: facilityId,
        transactionDate: { gte: windowStart, lte: referenceDate },
      },
      select: {
        transactionDate: true,
        extendedPrice: true,
      },
    }),
    prisma.rebate.findMany({
      where: {
        facilityId: facilityId,
        payPeriodEnd: { gte: windowStart, lte: referenceDate },
      },
      select: {
        payPeriodEnd: true,
        rebateEarned: true,
      },
    }),
  ])

  const lifecycle = computeContractLifecycleDistribution(
    contracts.map((c) => ({
      status: c.status,
      effectiveDate: c.effectiveDate,
      expirationDate: c.expirationDate,
    })),
    referenceDate,
  )

  const monthlyTrend = buildMonthlySpendRebateTrend(
    cogRecords.map((r) => ({
      transactionDate: r.transactionDate,
      extendedPrice: Number(r.extendedPrice ?? 0),
    })),
    rebates.map((r) => ({
      periodEndDate: r.payPeriodEnd,
      rebateEarned: Number(r.rebateEarned ?? 0),
    })),
    { months, referenceDate },
  )

  const spendTrend = completeMonthSpendTrend(monthlyTrend, referenceDate)

  return serialize({ lifecycle, monthlyTrend, spendTrend })
}
