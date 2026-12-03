"use server"

import { prisma } from "@/lib/db"
import { requireFacility } from "@/lib/actions/auth"
import { serialize } from "@/lib/serialize"
import {
  classifySpendTrend,
  completeMonthWindow,
  utcMonthKey,
} from "@/lib/cog/analytics"

const TREND_MONTHS = 6

export async function getCogSpendTrend(_facilityId: string): Promise<{
  monthlySpend: number[]
  monthlyBreakdown: Array<{ month: string; spend: number }>
  recordCount: number
  trend: "up" | "down" | "stable"
  changePct: number
  recentAvg: number
  priorAvg: number
  excludedPartialMonth: string
}> {
  try {
    const { facility } = await requireFacility()
    const window = completeMonthWindow(new Date(), TREND_MONTHS)
    const rows = await prisma.cOGRecord.findMany({
      where: {
        facilityId: facility.id,
        transactionDate: { gte: window.start, lt: window.endExclusive },
      },
      select: { transactionDate: true, extendedPrice: true },
    })

    const buckets = new Map<string, number>(
      window.monthKeys.map((key) => [key, 0]),
    )
    for (const r of rows) {
      if (!r.transactionDate) continue
      const key = utcMonthKey(r.transactionDate)
      if (buckets.has(key)) {
        buckets.set(key, (buckets.get(key) ?? 0) + Number(r.extendedPrice ?? 0))
      }
    }
    const monthlyBreakdown = Array.from(buckets.entries()).map(
      ([month, spend]) => ({ month, spend }),
    )
    const monthlySpend = monthlyBreakdown.map((m) => m.spend)
    const { changePct, trend } = classifySpendTrend(monthlySpend)
    const recent = monthlySpend.slice(-3)
    const prior = monthlySpend.slice(-6, -3)
    const recentAvg =
      recent.length > 0 ? recent.reduce((s, v) => s + v, 0) / recent.length : 0
    const priorAvg =
      prior.length > 0 ? prior.reduce((s, v) => s + v, 0) / prior.length : 0
    return serialize({
      monthlySpend,
      monthlyBreakdown,
      recordCount: rows.length,
      trend,
      changePct,
      recentAvg,
      priorAvg,
      excludedPartialMonth: window.partialMonthKey,
    })
  } catch (err) {
    console.error("[getCogSpendTrend]", err)
    throw err
  }
}
