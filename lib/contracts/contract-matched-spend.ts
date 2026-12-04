import { prisma } from "@/lib/db"
import type { Prisma } from "@/lib/generated/prisma/client"
import { ACCRUAL_SPEND_MATCH_STATUSES } from "@/lib/contracts/accrual-spend-filter"
import {
  cogFacilityWhere,
  contractParticipatingFacilityIds,
  type ContractFacilityLinks,
} from "@/lib/contracts/contract-facility-scope"
import { endOfDayUTC } from "@/lib/contracts/recompute/accrual-windows"
import { isRebateEarnedInWindow } from "@/lib/contracts/rebate-earned-filter"

export interface MatchedSpendContract extends ContractFacilityLinks {
  id: string
}

export interface SpendWindow {
  from?: Date | null
  to?: Date | null
}

function windowWhere(window: SpendWindow): Prisma.COGRecordWhereInput {
  if (!window.from && !window.to) return {}
  return {
    transactionDate: {
      ...(window.from ? { gte: window.from } : {}),
      ...(window.to ? { lte: window.to } : {}),
    },
  }
}

function groupByFacilitySet<T extends MatchedSpendContract>(
  contracts: readonly T[],
): { facilityIds: string[]; contracts: T[] }[] {
  const groups = new Map<string, { facilityIds: string[]; contracts: T[] }>()
  for (const c of contracts) {
    const facilityIds = contractParticipatingFacilityIds(c)
    const key = facilityIds.join(",")
    const group = groups.get(key) ?? { facilityIds, contracts: [] }
    group.contracts.push(c)
    groups.set(key, group)
  }
  return [...groups.values()]
}

function matchedWhere(
  facilityIds: string[],
  contractIds: string[],
): Prisma.COGRecordWhereInput {
  return {
    ...(facilityIds.length > 0 ? cogFacilityWhere(facilityIds) : {}),
    contractId: { in: contractIds },
    matchStatus: { in: [...ACCRUAL_SPEND_MATCH_STATUSES] },
  }
}

export async function loadContractsMatchedSpend(
  contracts: readonly MatchedSpendContract[],
  window: SpendWindow = {},
): Promise<Map<string, number>> {
  const out = new Map<string, number>()
  if (contracts.length === 0) return out
  await Promise.all(
    groupByFacilitySet(contracts).map(async (group) => {
      const rows = await prisma.cOGRecord.groupBy({
        by: ["contractId"],
        where: {
          ...matchedWhere(
            group.facilityIds,
            group.contracts.map((c) => c.id),
          ),
          ...windowWhere(window),
        },
        _sum: { extendedPrice: true },
      })
      for (const row of rows) {
        if (row.contractId) out.set(row.contractId, Number(row._sum.extendedPrice ?? 0))
      }
    }),
  )
  return out
}

export interface DailySpend {
  day: Date
  spend: number
}

export async function loadContractsMatchedDailySpend(
  contracts: readonly MatchedSpendContract[],
  window: SpendWindow,
): Promise<Map<string, DailySpend[]>> {
  const out = new Map<string, DailySpend[]>()
  if (contracts.length === 0) return out
  await Promise.all(
    groupByFacilitySet(contracts).map(async (group) => {
      const rows = await prisma.cOGRecord.groupBy({
        by: ["contractId", "transactionDate"],
        where: {
          ...matchedWhere(
            group.facilityIds,
            group.contracts.map((c) => c.id),
          ),
          ...windowWhere(window),
        },
        _sum: { extendedPrice: true },
      })
      for (const row of rows) {
        if (!row.contractId) continue
        const list = out.get(row.contractId) ?? []
        list.push({ day: row.transactionDate, spend: Number(row._sum.extendedPrice ?? 0) })
        out.set(row.contractId, list)
      }
    }),
  )
  return out
}

export interface EarnedPeriodRow {
  payPeriodStart: Date | string | null
  payPeriodEnd: Date | string | null
  rebateEarned: number | string | { toString(): string } | null
}

export interface EarnedRateBasis {
  rebateEarned: number
  periodSpend: number
  ratePct: number | null
}

function mergeIntervals(
  intervals: { startMs: number; endMs: number }[],
): { startMs: number; endMs: number }[] {
  const sorted = [...intervals].sort((a, b) => a.startMs - b.startMs)
  const merged: { startMs: number; endMs: number }[] = []
  for (const iv of sorted) {
    const last = merged[merged.length - 1]
    if (last && iv.startMs <= last.endMs) last.endMs = Math.max(last.endMs, iv.endMs)
    else merged.push({ ...iv })
  }
  return merged
}

export function earnedRebateRate(
  rebates: readonly EarnedPeriodRow[],
  dailySpend: readonly DailySpend[],
  windowStart: Date | null,
  asOf: Date,
): EarnedRateBasis {
  let rebateEarned = 0
  const intervals: { startMs: number; endMs: number }[] = []
  for (const r of rebates) {
    if (!isRebateEarnedInWindow(r, windowStart, asOf)) continue
    rebateEarned += Number(r.rebateEarned ?? 0)
    if (r.payPeriodStart == null || r.payPeriodEnd == null) continue
    const start = new Date(r.payPeriodStart)
    const end = endOfDayUTC(new Date(r.payPeriodEnd))
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) continue
    intervals.push({ startMs: start.getTime(), endMs: end.getTime() })
  }
  const merged = mergeIntervals(intervals)
  let periodSpend = 0
  for (const d of dailySpend) {
    const t = d.day.getTime()
    if (merged.some((iv) => t >= iv.startMs && t <= iv.endMs)) periodSpend += d.spend
  }
  return {
    rebateEarned,
    periodSpend,
    ratePct: periodSpend > 0 ? (rebateEarned / periodSpend) * 100 : null,
  }
}

export function combineEarnedRateBases(bases: Iterable<EarnedRateBasis>): EarnedRateBasis {
  let rebateEarned = 0
  let periodSpend = 0
  for (const b of bases) {
    rebateEarned += b.rebateEarned
    periodSpend += b.periodSpend
  }
  return {
    rebateEarned,
    periodSpend,
    ratePct: periodSpend > 0 ? (rebateEarned / periodSpend) * 100 : null,
  }
}
