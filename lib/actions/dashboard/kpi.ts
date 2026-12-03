"use server"

import { prisma } from "@/lib/db"
import { cacheLife, cacheTag } from "next/cache"
import { facilityAnalyticsTag } from "@/lib/actions/analytics/_cached"
import { floorToHour } from "@/lib/dates/floor-to-hour"
import { excludeNonInboxAlerts } from "@/lib/alerts/alert-scope"
import { ContractStatus } from "@/lib/generated/prisma/client"
import { requireFacility } from "@/lib/actions/auth"
import { contractsOwnedByFacility } from "@/lib/actions/contracts-auth"
import { serialize } from "@/lib/serialize"
import {
  sumEarnedRebatesLifetime,
  sumEarnedRebatesYTD,
} from "@/lib/contracts/rebate-earned-filter"
import {
  sumCollectedOnRebatesEarnedInWindow,
  sumCollectedRebates,
  sumCollectedRebatesInWindow,
} from "@/lib/contracts/rebate-collected-filter"
import { getPeriodRangeStart } from "@/lib/dates/period-range"
import {
  computeDashboardKPIs,
  type DashboardKPIs,
  type KPIInputContract,
} from "@/lib/dashboard/kpi-calc"
import {
  projectAnnualSpend,
  type MonthlySpendObservation,
  type SpendProjection,
} from "@/lib/dashboard/spend-projection"
import {
  summarizeAlerts,
  type AlertStatus as AlertStatusEnum,
  type AlertSeverity as AlertSeverityEnum,
  type AlertSummary,
} from "@/lib/dashboard/alert-severity"
import {
  rankAlerts,
  type AlertForRanking,
  type AlertSeverity,
  type AlertTypeValue,
  type RankedAlert,
} from "@/lib/alerts/priority-ranker"

export interface DashboardKPISummary extends DashboardKPIs {
  spendProjection: SpendProjection
  alertSummary: AlertSummary
  topAlerts: RankedAlert[]
}

const RANKABLE_ALERT_TYPES: ReadonlyArray<AlertTypeValue> = [
  "off_contract",
  "expiring_contract",
  "tier_threshold",
  "rebate_due",
  "payment_due",
  "other",
]

function normalizeAlertType(value: string): AlertTypeValue {
  return (RANKABLE_ALERT_TYPES as readonly string[]).includes(value)
    ? (value as AlertTypeValue)
    : "other"
}

function extractDollarImpact(
  alertType: string,
  metadata: Record<string, unknown>,
): number | null {
  const pick = (k: string): number | null => {
    const v = metadata[k]
    return typeof v === "number" && Number.isFinite(v) ? v : null
  }
  switch (alertType) {
    case "off_contract":
      return pick("total_amount")
    case "expiring_contract":
      return pick("annual_value")
    case "tier_threshold":
      return pick("amount_needed")
    case "rebate_due":
    case "payment_due":
      return pick("amount")
    default:
      return null
  }
}

export async function getDashboardKPISummary(): Promise<DashboardKPISummary> {
  const { facility } = await requireFacility()
  return computeDashboardKPISummary(facility.id, floorToHour(new Date()))
}

async function computeDashboardKPISummary(
  facilityId: string,
  referenceDate: Date,
): Promise<DashboardKPISummary> {
  "use cache"
  cacheTag(facilityAnalyticsTag(facilityId))
  cacheLife("minutes")

  const facilityContractFilter = {
    ...contractsOwnedByFacility(facilityId),
    status: {
      in: [
        ContractStatus.active,
        ContractStatus.expiring,
        ContractStatus.draft,
        ContractStatus.pending,
      ],
    },
  }

  const ytdStart = new Date(
    Date.UTC(referenceDate.getUTCFullYear(), 0, 1, 0, 0, 0, 0),
  )

  const spendHistoryStart = new Date(
    Date.UTC(referenceDate.getUTCFullYear(), referenceDate.getUTCMonth() - 12, 1),
  )

  const currentMonthStart = new Date(
    Date.UTC(referenceDate.getUTCFullYear(), referenceDate.getUTCMonth(), 1),
  )

  const [
    contractRows,
    totalSpendYTDAgg,
    onContractSpendYTDAgg,
    currentMonthSpendAgg,
    rebateRows,
    alertRows,
    spendHistoryRows,
  ] = await Promise.all([
    prisma.contract.findMany({
      where: facilityContractFilter,
      select: {
        status: true,
        totalValue: true,
        effectiveDate: true,
        expirationDate: true,
        marketShareCommitment: true,
        currentMarketShare: true,
      },
    }),
    prisma.cOGRecord.aggregate({
      where: {
        facilityId,
        transactionDate: { gte: ytdStart, lte: referenceDate },
      },
      _sum: { extendedPrice: true },
    }),
    prisma.cOGRecord.aggregate({
      where: {
        facilityId,
        transactionDate: { gte: ytdStart, lte: referenceDate },
        matchStatus: { in: ["on_contract", "price_variance"] },
      },
      _sum: { extendedPrice: true },
    }),
    prisma.cOGRecord.aggregate({
      where: {
        facilityId,
        transactionDate: { gte: currentMonthStart, lte: referenceDate },
      },
      _sum: { extendedPrice: true },
    }),
    prisma.rebate.findMany({
      where: {
        contract: contractsOwnedByFacility(facilityId),
        facilityId,
      },
      select: {
        payPeriodEnd: true,
        rebateEarned: true,
        collectionDate: true,
        rebateCollected: true,
      },
    }),
    prisma.alert.findMany({
      where: { facilityId, portalType: "facility", AND: excludeNonInboxAlerts() },
      select: {
        id: true,
        status: true,
        severity: true,
        alertType: true,
        metadata: true,
        createdAt: true,
      },
    }),
    prisma.cOGRecord.findMany({
      where: {
        facilityId,
        transactionDate: { gte: spendHistoryStart, lte: referenceDate },
      },
      select: { transactionDate: true, extendedPrice: true },
    }),
  ])

  const kpiContracts: KPIInputContract[] = contractRows.map((c) => ({
    status: c.status,
    totalValue: Number(c.totalValue ?? 0),
    effectiveDate: c.effectiveDate ?? null,
    expirationDate: c.expirationDate ?? null,
  }))

  const alertSummary = summarizeAlerts({
    alerts: alertRows.map((a) => ({
      status: a.status as AlertStatusEnum,
      severity: a.severity as AlertSeverityEnum,
      alertType: a.alertType,
    })),
  })
  const pendingAlerts = alertSummary.totalUnresolved

  const ytdRangeStart = getPeriodRangeStart("ytd", referenceDate)
  const kpis = computeDashboardKPIs({
    contracts: kpiContracts,
    totalSpendYTD: Number(totalSpendYTDAgg._sum.extendedPrice ?? 0),
    onContractSpendYTD: Number(onContractSpendYTDAgg._sum.extendedPrice ?? 0),
    rebateAgg: {
      earnedYTD: sumEarnedRebatesYTD(rebateRows, referenceDate),
      collectedYTD: sumCollectedRebatesInWindow(rebateRows, ytdRangeStart, referenceDate),
      collectedOfEarnedYTD: sumCollectedOnRebatesEarnedInWindow(
        rebateRows,
        ytdRangeStart,
        referenceDate,
      ),
      earnedLifetime: sumEarnedRebatesLifetime(rebateRows, referenceDate),
      collectedLifetime: sumCollectedRebates(rebateRows),
    },
    pendingAlerts,
    referenceDate,
  })

  const monthMap = new Map<string, number>()
  for (const row of spendHistoryRows) {
    if (!row.transactionDate) continue
    const key = row.transactionDate.toISOString().slice(0, 7)
    monthMap.set(key, (monthMap.get(key) ?? 0) + Number(row.extendedPrice ?? 0))
  }
  const history: MonthlySpendObservation[] = Array.from(monthMap.entries())
    .map(([month, spend]) => ({ month, spend }))
    .sort((a, b) => a.month.localeCompare(b.month))

  const spendProjection = projectAnnualSpend({
    history,
    currentMonthToDate: Number(currentMonthSpendAgg._sum.extendedPrice ?? 0),
    referenceDate,
  })

  const unresolved = alertRows.filter(
    (a) => a.status === "new_alert" || a.status === "read",
  )
  const forRanking: AlertForRanking[] = unresolved.map((r) => {
    const metadata = (r.metadata ?? {}) as Record<string, unknown>
    return {
      id: r.id,
      severity: r.severity as AlertSeverity,
      alertType: normalizeAlertType(r.alertType),
      dollarImpact: extractDollarImpact(r.alertType, metadata),
      createdAt: r.createdAt,
    }
  })
  const topAlerts = rankAlerts(forRanking).slice(0, 5)

  return serialize({
    ...kpis,
    spendProjection,
    alertSummary,
    topAlerts,
  })
}
