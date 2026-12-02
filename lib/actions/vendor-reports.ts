"use server"

import { rebateOutstanding } from "@/lib/contracts/rebate-outstanding"
import { prisma } from "@/lib/db"
import { requireVendorDivisionScope } from "@/lib/divisions/caller-divisions"
import { contractsPrimaryOwnedByVendor } from "@/lib/actions/contracts-vendor-auth"
import { serialize } from "@/lib/serialize"
import { sumCollectedRebates } from "@/lib/contracts/rebate-collected-filter"
import {
  sumEarnedRebatesLifetime,
  sumEarnedRebatesYTD,
} from "@/lib/contracts/rebate-earned-filter"
import { computeVendorCompliance } from "@/lib/contracts/vendor-compliance"
import { getTrailing12MonthWindow } from "@/lib/dates/trailing-window"
import { displayContractNumber } from "@/lib/contracts/contract-number"
import { isContractInForce } from "@/lib/contracts/lifecycle-status"

function coerceDate(value: Date | string | null | undefined): Date | null {
  if (value == null) return null
  const d = value instanceof Date ? value : new Date(value)
  return Number.isNaN(d.getTime()) ? null : d
}

function windowByPayPeriodEnd<
  T extends { payPeriodEnd: Date | string | null },
>(rows: readonly T[], start: Date, end: Date): T[] {
  return rows.filter((r) => {
    const d = coerceDate(r.payPeriodEnd)
    return d !== null && d >= start && d <= end
  })
}

function windowByCollectionDate<
  T extends { collectionDate: Date | string | null },
>(rows: readonly T[], start: Date, end: Date): T[] {
  return rows.filter((r) => {
    const d = coerceDate(r.collectionDate)
    return d !== null && d >= start && d <= end
  })
}

async function sumCogSpendByContract(
  contractIds: readonly string[],
  window?: { start: Date; end: Date },
): Promise<Map<string, number>> {
  const map = new Map<string, number>()
  if (contractIds.length === 0) return map
  const grouped = await prisma.cOGRecord.groupBy({
    by: ["contractId"],
    where: {
      contractId: { in: [...contractIds] },
      ...(window
        ? { transactionDate: { gte: window.start, lte: window.end } }
        : {}),
    },
    _sum: { extendedPrice: true },
  })
  for (const row of grouped) {
    if (!row.contractId) continue
    map.set(row.contractId, Number(row._sum.extendedPrice ?? 0))
  }
  return map
}

export interface VendorContractReport {
  id: string
  name: string
  facilityName: string
  totalSpend: number
  rebateEarned: number
  status: string
}

export async function getVendorReportData(_vendorId?: string): Promise<VendorContractReport[]> {
  const { vendor, divisionIds } = await requireVendorDivisionScope()

  const contracts = await prisma.contract.findMany({
    where: contractsPrimaryOwnedByVendor(vendor.id, divisionIds),
    include: {
      facility: { select: { name: true } },
      periods: {
        select: { totalSpend: true },
      },
      rebates: {
        select: {
          rebateEarned: true,
          rebateCollected: true,
          payPeriodEnd: true,
          collectionDate: true,
        },
      },
    },
    orderBy: { name: "asc" },
    take: 50,
  })

  const contractIds = contracts.map((c) => c.id)
  const cogSpendByContract = await sumCogSpendByContract(contractIds)

  return serialize(
    contracts.map((c) => {
      const periodSpend = c.periods.reduce(
        (sum, p) => sum + Number(p.totalSpend ?? 0),
        0,
      )
      const cogSpend = cogSpendByContract.get(c.id) ?? 0
      return {
        id: c.id,
        name: c.name,
        facilityName: c.facility?.name ?? "N/A",
        totalSpend: periodSpend > 0 ? periodSpend : cogSpend,
        rebateEarned: sumEarnedRebatesLifetime(c.rebates),
        status: c.status,
      }
    }),
  )
}

export interface VendorRebateStatementRow {
  contractId: string
  contractName: string
  facilityName: string
  earnedThisPeriod: number
  collectedThisPeriod: number
  outstanding: number
  [key: string]: unknown
}

export async function getVendorRebateStatement(
  periodStart: string,
  periodEnd: string,
): Promise<VendorRebateStatementRow[]> {
  const { vendor, divisionIds } = await requireVendorDivisionScope()

  const start = new Date(periodStart)
  const end = new Date(periodEnd)
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
    throw new Error(`Invalid period: ${periodStart} → ${periodEnd}`)
  }

  const contracts = await prisma.contract.findMany({
    where: contractsPrimaryOwnedByVendor(vendor.id, divisionIds),
    select: {
      id: true,
      name: true,
      facility: { select: { name: true } },
      rebates: {
        select: {
          rebateEarned: true,
          rebateCollected: true,
          payPeriodEnd: true,
          collectionDate: true,
        },
      },
    },
    orderBy: { name: "asc" },
  })

  const today = new Date()

  const rows = contracts.map((c) => {
    const earnedThisPeriod = sumEarnedRebatesLifetime(
      windowByPayPeriodEnd(c.rebates, start, end),
      today,
    )

    const collectedThisPeriod = sumCollectedRebates(
      windowByCollectionDate(c.rebates, start, end),
    )

    const lifetimeEarned = sumEarnedRebatesLifetime(c.rebates, today)
    const lifetimeCollected = sumCollectedRebates(c.rebates)

    return {
      contractId: c.id,
      contractName: c.name,
      facilityName: c.facility?.name ?? "N/A",
      earnedThisPeriod,
      collectedThisPeriod,
      outstanding: rebateOutstanding(lifetimeEarned, lifetimeCollected),
    }
  })

  return serialize(rows)
}

export interface VendorPerformanceSummaryRow {
  facilityId: string
  facilityName: string
  spend: number
  earned: number
  collected: number
  compliancePercent: number
  marketSharePercent: number
  [key: string]: unknown
}

export async function getVendorPerformanceSummary(
  periodStart: string,
  periodEnd: string,
): Promise<VendorPerformanceSummaryRow[]> {
  const { vendor, divisionIds } = await requireVendorDivisionScope()

  const start = new Date(periodStart)
  const end = new Date(periodEnd)
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
    throw new Error(`Invalid period: ${periodStart} → ${periodEnd}`)
  }

  const contracts = await prisma.contract.findMany({
    where: contractsPrimaryOwnedByVendor(vendor.id, divisionIds),
    select: {
      id: true,
      facilityId: true,
      facility: { select: { id: true, name: true } },
      status: true,
      expirationDate: true,
      annualValue: true,
      totalValue: true,
      currentMarketShare: true,
      periods: {
        where: {
          AND: [
            { periodStart: { lte: end } },
            { periodEnd: { gte: start } },
          ],
        },
        select: { totalSpend: true },
      },
      rebates: {
        select: {
          rebateEarned: true,
          rebateCollected: true,
          payPeriodEnd: true,
          collectionDate: true,
        },
      },
    },
  })

  const contractIds = contracts.map((c) => c.id)
  const cogSpendByContract = await sumCogSpendByContract(contractIds, {
    start,
    end,
  })

  const today = new Date()

  const { start: trailing12MoStart } = getTrailing12MonthWindow(today)
  const spend12ByFacilityRows = await prisma.cOGRecord.groupBy({
    by: ["facilityId"],
    where: {
      vendorId: vendor.id,
      transactionDate: { gte: trailing12MoStart, lte: today },
    },
    _sum: { extendedPrice: true },
  })
  const spend12ByFacility = new Map<string, number>(
    spend12ByFacilityRows.map((r) => [
      r.facilityId,
      Number(r._sum.extendedPrice ?? 0),
    ]),
  )

  type Acc = {
    facilityId: string
    facilityName: string
    spend: number
    earned: number
    collected: number
    annualTargets: number[]
    marketShareSamples: number[]
  }
  const byFacility = new Map<string, Acc>()
  for (const c of contracts) {
    const fid = c.facilityId ?? c.facility?.id ?? "__no_facility__"
    const fname = c.facility?.name ?? "Unattributed"

    const periodSpend = c.periods.reduce(
      (s, p) => s + Number(p.totalSpend ?? 0),
      0,
    )
    const cogSpend = cogSpendByContract.get(c.id) ?? 0
    const spendForContract = periodSpend > 0 ? periodSpend : cogSpend

    const earnedForContract = sumEarnedRebatesLifetime(
      windowByPayPeriodEnd(c.rebates, start, end),
      today,
    )
    const collectedForContract = sumCollectedRebates(
      windowByCollectionDate(c.rebates, start, end),
    )

    const acc = byFacility.get(fid) ?? {
      facilityId: fid,
      facilityName: fname,
      spend: 0,
      earned: 0,
      collected: 0,
      annualTargets: [],
      marketShareSamples: [],
    }
    acc.spend += spendForContract
    acc.earned += earnedForContract
    acc.collected += collectedForContract
    if (isContractInForce(c)) {
      acc.annualTargets.push(Number(c.annualValue || c.totalValue || 0))
    }
    if (c.currentMarketShare != null)
      acc.marketShareSamples.push(Number(c.currentMarketShare))
    byFacility.set(fid, acc)
  }

  const rows = Array.from(byFacility.values()).map((a) => ({
    facilityId: a.facilityId,
    facilityName: a.facilityName,
    spend: a.spend,
    earned: a.earned,
    collected: a.collected,
    compliancePercent:
      computeVendorCompliance({
        spend12Mo: spend12ByFacility.get(a.facilityId) ?? 0,
        annualTargets: a.annualTargets,
      }) ?? 0,
    marketSharePercent: a.marketShareSamples.length
      ? a.marketShareSamples.reduce((s, n) => s + n, 0) /
        a.marketShareSamples.length
      : 0,
  }))

  rows.sort((a, b) => a.facilityName.localeCompare(b.facilityName))
  return serialize(rows)
}

export interface VendorContractRosterRow {
  contractId: string
  contractName: string
  contractNumber: string | null
  facilityName: string
  status: string
  effectiveDate: Date | string
  expirationDate: Date | string
  rebateMethod: string
  lastActivity: Date | string | null
  rebateEarnedYTD: number
  rebateEarnedLifetime: number
  [key: string]: unknown
}

export async function getVendorContractRoster(): Promise<
  VendorContractRosterRow[]
> {
  const { vendor, divisionIds } = await requireVendorDivisionScope()

  const contracts = await prisma.contract.findMany({
    where: contractsPrimaryOwnedByVendor(vendor.id, divisionIds),
    select: {
      id: true,
      name: true,
      contractNumber: true,
      status: true,
      effectiveDate: true,
      expirationDate: true,
      facility: { select: { name: true } },
      terms: {
        select: { rebateMethod: true },
        orderBy: { createdAt: "asc" },
        take: 1,
      },
      rebates: {
        select: {
          rebateEarned: true,
          payPeriodEnd: true,
          collectionDate: true,
        },
      },
    },
    orderBy: [{ status: "asc" }, { name: "asc" }],
  })

  const today = new Date()

  const rows = contracts.map((c) => {
    let lastActivity: Date | null = null
    for (const r of c.rebates) {
      const ppe = r.payPeriodEnd
      if (!ppe) continue
      const d = ppe instanceof Date ? ppe : new Date(ppe)
      if (Number.isNaN(d.getTime())) continue
      if (lastActivity === null || d > lastActivity) lastActivity = d
    }
    return {
      contractId: c.id,
      contractName: c.name,
      contractNumber: displayContractNumber(c),
      facilityName: c.facility?.name ?? "Unattributed",
      status: c.status,
      effectiveDate: c.effectiveDate,
      expirationDate: c.expirationDate,
      rebateMethod: c.terms[0]?.rebateMethod ?? "—",
      lastActivity,
      rebateEarnedYTD: sumEarnedRebatesYTD(c.rebates, today),
      rebateEarnedLifetime: sumEarnedRebatesLifetime(c.rebates, today),
    }
  })

  return serialize(rows)
}
