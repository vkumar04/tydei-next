"use server"

import { prisma } from "@/lib/db"
import { primaryMembershipOf } from "@/lib/auth/membership"
import { requireAuth, requireFacility } from "@/lib/actions/auth"
import {
  contractOwnershipWhere,
  contractsOwnedByFacility,
} from "@/lib/actions/contracts-auth"
import { contractsPrimaryOwnedByVendor } from "@/lib/actions/contracts-vendor-auth"
import { callerVendorDivisionIds } from "@/lib/divisions/caller-divisions"
import { EVERGREEN_DATE } from "@/lib/contracts/evergreen"
import {
  daysUntilExpiration,
  effectiveContractStatus,
  inForceContractWhere,
} from "@/lib/contracts/lifecycle-status"
import { addDays } from "date-fns"
import { z } from "zod"
import type { Prisma } from "@/lib/generated/prisma/client"
import { serialize } from "@/lib/serialize"
import {
  buildRealPerformanceHistory,
  type PerformanceHistoryRow,
} from "@/lib/renewals/performance-history"
import { sumEarnedRebatesLifetime } from "@/lib/contracts/rebate-earned-filter"
import { withBucketedRebates } from "@/lib/reports/rebate-period-buckets"
import {
  loadContractsAccrualDailySpend,
  type AccrualSpendContract,
} from "@/lib/contracts/contract-accrual-spend"
import { loadContractsMatchedDailySpend } from "@/lib/contracts/contract-matched-spend"
import { getTrailing12MonthWindow } from "@/lib/dates/trailing-window"
import { displayContractNumber } from "@/lib/contracts/contract-number"
import type { VendorRenewalStageOverrideView } from "@/lib/renewals/vendor-stages"

export interface ExpiringContract {
  id: string
  name: string
  contractNumber: string | null
  vendorName: string
  vendorId: string
  facilityName: string | null
  facilityId: string | null
  expirationDate: string
  daysUntilExpiry: number
  status: string
  contractType: string
  totalSpend: number
  totalRebate: number
  tierAchieved: number | null
  autoRenewal: boolean
  currentSpend?: number
  rebatesEarned?: number
  marketShareCommitment?: number | null
  currentMarketShare?: number | null
  tier?: { current: number; total: number }
  daysUntilExpiration?: number
  renewalStageOverride?: VendorRenewalStageOverrideView | null
}

export interface RenewalSummary {
  contract: {
    id: string
    name: string
    contractNumber: string | null
    vendorName: string
    effectiveDate: string
    expirationDate: string
    autoRenewal: boolean
  }
  daysUntilExpiry: number
  totalSpend: number
  totalRebate: number
  tierAchieved: number | null
  renewalRecommendation: string
}

async function trailing12moSpendByContract(
  contractIds: string[],
): Promise<Map<string, number>> {
  const spend = new Map<string, number>()
  if (contractIds.length === 0) return spend

  const { start: windowStart, end: windowEnd } = getTrailing12MonthWindow()

  const [periodGroups, cogGroups] = await Promise.all([
    prisma.contractPeriod.groupBy({
      by: ["contractId"],
      where: {
        contractId: { in: contractIds },
        periodEnd: { gte: windowStart, lte: windowEnd },
      },
      _sum: { totalSpend: true },
    }),
    prisma.cOGRecord.groupBy({
      by: ["contractId"],
      where: {
        contractId: { in: contractIds },
        transactionDate: { gte: windowStart, lte: windowEnd },
      },
      _sum: { extendedPrice: true },
    }),
  ])

  const cogByContract = new Map<string, number>()
  for (const g of cogGroups) {
    if (g.contractId) {
      cogByContract.set(g.contractId, Number(g._sum.extendedPrice ?? 0))
    }
  }
  for (const id of contractIds) {
    spend.set(id, cogByContract.get(id) ?? 0)
  }
  for (const g of periodGroups) {
    const periodSpend = Number(g._sum.totalSpend ?? 0)
    if (periodSpend > 0) spend.set(g.contractId, periodSpend)
  }
  return spend
}

export interface NextExpiringContract {
  id: string
  name: string
  vendorName: string
  expirationDate: string
}

const nextExpiringInputSchema = z.object({
  windowDays: z.number().int().positive().max(3650),
})

export async function getNextExpiringContract(input: {
  windowDays: number
}): Promise<NextExpiringContract | null> {
  const { facility } = await requireFacility()
  const { windowDays } = nextExpiringInputSchema.parse(input)
  const now = new Date()
  const windowEnd = addDays(now, windowDays)
  const next = await prisma.contract.findFirst({
    where: {
      AND: [
        contractsOwnedByFacility(facility.id),
        inForceContractWhere(now),
        { expirationDate: { gt: windowEnd, not: EVERGREEN_DATE } },
      ],
    },
    select: {
      id: true,
      name: true,
      expirationDate: true,
      vendor: { select: { name: true } },
    },
    orderBy: [{ expirationDate: "asc" }, { id: "asc" }],
  })
  if (!next) return null
  return {
    id: next.id,
    name: next.name,
    vendorName: next.vendor.name,
    expirationDate: next.expirationDate.toISOString(),
  }
}

export async function getExpiringContracts(input: {
  facilityId?: string
  vendorId?: string
  windowDays: number
  includeRenewalStageOverrides?: boolean
}): Promise<ExpiringContract[]> {
  const session = await requireAuth()
  const member = await prisma.member.findFirst({
    ...primaryMembershipOf(session.user.id),
    include: { organization: { include: { facility: true, vendor: true } } },
  })
  const facilityId = member?.organization?.facility?.id ?? null
  const vendorId = member?.organization?.vendor?.id ?? null
  if (!facilityId && !vendorId) {
    throw new Error("No facility or vendor associated with this account")
  }
  const { windowDays } = input

  const now = new Date()
  const windowEnd = addDays(now, windowDays)

  const vendorDivisionIds = facilityId
    ? undefined
    : await callerVendorDivisionIds(session.user.id, vendorId as string)
  const tenantWhere: Prisma.ContractWhereInput = facilityId
    ? contractsOwnedByFacility(facilityId)
    : contractsPrimaryOwnedByVendor(vendorId as string, vendorDivisionIds)

  const contracts = await prisma.contract.findMany({
    where: {
      AND: [
        tenantWhere,
        {
          status: { in: ["active", "expiring", "expired"] },
          expirationDate: { lte: windowEnd, not: EVERGREEN_DATE },
        },
      ],
    },
    include: {
      vendor: { select: { id: true, name: true } },
      facility: { select: { id: true, name: true } },
      periods: {
        select: { tierAchieved: true },
        orderBy: { periodEnd: "desc" },
        take: 1,
      },
      rebates: { select: { rebateEarned: true, payPeriodEnd: true } },
    },
    orderBy: { expirationDate: "asc" },
  })

  const spendByContract = await trailing12moSpendByContract(
    contracts.map((c) => c.id),
  )
  const overrides =
    facilityId || !vendorId || input.includeRenewalStageOverrides !== true
      ? null
      : await loadVendorRenewalStageOverrides(
          contracts.map((c) => c.id),
          vendorId,
          vendorDivisionIds,
        )

  return serialize(contracts.map((c) => {
    const totalSpend = spendByContract.get(c.id) ?? 0
    const totalRebate = sumEarnedRebatesLifetime(c.rebates)
    const latestTier = c.periods[0]?.tierAchieved ?? null
    const daysUntilExpiry = daysUntilExpiration(c.expirationDate, now)

    return {
      id: c.id,
      name: c.name,
      contractNumber: displayContractNumber(c),
      vendorName: c.vendor.name,
      vendorId: c.vendor.id,
      facilityName: c.facility?.name ?? null,
      facilityId: c.facility?.id ?? null,
      expirationDate: c.expirationDate.toISOString(),
      daysUntilExpiry,
      status: effectiveContractStatus(c, now),
      contractType: c.contractType,
      totalSpend,
      totalRebate,
      tierAchieved: latestTier,
      autoRenewal: c.autoRenewal,
      marketShareCommitment:
        c.marketShareCommitment != null
          ? Number(c.marketShareCommitment)
          : null,
      currentMarketShare:
        c.currentMarketShare != null
          ? Number(c.currentMarketShare)
          : null,
      ...(overrides ? { renewalStageOverride: overrides.get(c.id) ?? null } : {}),
    }
  }))
}

async function loadVendorRenewalStageOverrides(
  contractIds: string[],
  vendorId: string,
  divisionIds: string[] | undefined,
): Promise<Map<string, VendorRenewalStageOverrideView>> {
  const byContract = new Map<string, VendorRenewalStageOverrideView>()
  if (contractIds.length === 0) return byContract
  const rows = await prisma.vendorRenewalStageOverride.findMany({
    where: {
      contractId: { in: contractIds },
      vendorId,
      contract: contractsPrimaryOwnedByVendor(vendorId, divisionIds),
    },
    select: { contractId: true, vendorId: true, stage: true, setForExpiration: true },
  })
  for (const r of rows) {
    byContract.set(r.contractId, {
      stage: r.stage,
      vendorId: r.vendorId,
      setForExpiration: r.setForExpiration.toISOString().slice(0, 10),
    })
  }
  return byContract
}

export async function getRenewalSummary(contractId: string): Promise<RenewalSummary> {
  const { facility } = await requireFacility()

  const contract = await prisma.contract.findFirstOrThrow({
    where: contractOwnershipWhere(contractId, facility.id),
    include: {
      vendor: { select: { name: true } },
      periods: {
        select: { tierAchieved: true },
        orderBy: { periodEnd: "desc" },
        take: 1,
      },
      rebates: { select: { rebateEarned: true, payPeriodEnd: true } },
    },
  })

  const now = new Date()
  const daysUntilExpiry = daysUntilExpiration(contract.expirationDate, now)
  const spendByContract = await trailing12moSpendByContract([contract.id])
  const totalSpend = spendByContract.get(contract.id) ?? 0
  const totalRebate = sumEarnedRebatesLifetime(contract.rebates)
  const tierAchieved = contract.periods[0]?.tierAchieved ?? null

  let recommendation = "Review terms and consider renewal."
  if (totalRebate > 0 && tierAchieved && tierAchieved >= 2) {
    recommendation = "Strong performance. Recommend renewal with potential for improved terms."
  } else if (daysUntilExpiry <= 30) {
    recommendation = "Urgent: Contract expiring soon. Initiate renewal immediately."
  }

  return serialize({
    contract: {
      id: contract.id,
      name: contract.name,
      contractNumber: displayContractNumber(contract),
      vendorName: contract.vendor.name,
      effectiveDate: contract.effectiveDate.toISOString(),
      expirationDate: contract.expirationDate.toISOString(),
      autoRenewal: contract.autoRenewal,
    },
    daysUntilExpiry,
    totalSpend,
    totalRebate,
    tierAchieved,
    renewalRecommendation: recommendation,
  })
}

export async function getContractPerformanceHistory(
  contractId: string,
): Promise<PerformanceHistoryRow[]> {
  const session = await requireAuth()
  const member = await prisma.member.findFirst({
    ...primaryMembershipOf(session.user.id),
    include: { organization: { include: { facility: true, vendor: true } } },
  })
  const facilityId = member?.organization?.facility?.id ?? null
  const vendorId = member?.organization?.vendor?.id ?? null
  if (!facilityId && !vendorId) return []

  const tenantWhere: Prisma.ContractWhereInput = facilityId
    ? contractsOwnedByFacility(facilityId)
    : contractsPrimaryOwnedByVendor(
        vendorId as string,
        await callerVendorDivisionIds(session.user.id, vendorId as string),
      )
  const owned = await prisma.contract.findFirst({
    where: { AND: [{ id: contractId }, tenantWhere] },
    select: {
      id: true,
      vendorId: true,
      additionalVendorIds: true,
      facilityId: true,
      contractFacilities: { select: { facilityId: true } },
      effectiveDate: true,
      expirationDate: true,
      terms: { select: { appliesTo: true, categories: true } },
    },
  })
  if (!owned) return []

  const [periods, rebates] = await Promise.all([
    prisma.contractPeriod.findMany({
      where: { contractId },
      select: {
        periodStart: true,
        periodEnd: true,
        totalSpend: true,
      },
      orderBy: { periodStart: "asc" },
    }),
    prisma.rebate.findMany({
      where: { contractId: owned.id },
      select: {
        payPeriodEnd: true,
        rebateEarned: true,
        collectionDate: true,
        rebateCollected: true,
      },
    }),
  ])

  const rebateYears = [
    ...new Set(rebates.map((r) => r.payPeriodEnd.getUTCFullYear())),
  ]
  const yearWindows = rebateYears.map((year) => ({
    periodStart: new Date(Date.UTC(year, 0, 1)),
    periodEnd: new Date(Date.UTC(year, 11, 31)),
  }))

  const spendPeriods =
    periods.length > 0
      ? periods.map((p) => ({
          periodStart: p.periodStart,
          periodEnd: p.periodEnd,
          totalSpend: Number(p.totalSpend),
          compliance: null,
        }))
      : await yearlyContractSpend(owned, facilityId)

  return buildRealPerformanceHistory({
    periods: spendPeriods,
    accruals: withBucketedRebates(yearWindows, rebates).map((w) => ({
      periodStart: w.periodStart,
      periodEnd: w.periodEnd,
      rebateEarned: w.rebateEarned,
    })),
  })
}

async function yearlyContractSpend(
  contract: AccrualSpendContract & { effectiveDate: Date; expirationDate: Date },
  callerFacilityId: string | null,
): Promise<
  { periodStart: Date; periodEnd: Date; totalSpend: number; compliance: null }[]
> {
  const now = new Date()
  const window = {
    from: contract.effectiveDate,
    to: contract.expirationDate.getTime() < now.getTime() ? contract.expirationDate : now,
  }
  if (window.to.getTime() < window.from.getTime()) return []
  const daily = callerFacilityId
    ? await loadContractsAccrualDailySpend([contract], callerFacilityId, window)
    : await loadContractsMatchedDailySpend([contract], window)
  const byYear = new Map<number, number>()
  for (const d of daily.get(contract.id) ?? []) {
    const year = d.day.getUTCFullYear()
    byYear.set(year, (byYear.get(year) ?? 0) + d.spend)
  }
  return [...byYear.entries()].map(([year, totalSpend]) => ({
    periodStart: new Date(Date.UTC(year, 0, 1)),
    periodEnd: new Date(Date.UTC(year, 11, 31)),
    totalSpend,
    compliance: null,
  }))
}
