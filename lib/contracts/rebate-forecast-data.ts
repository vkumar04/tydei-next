import { prisma } from "@/lib/db"
import { serialize } from "@/lib/serialize"
import {
  computeRebateForecast,
  type RebateForecast,
  type RebateForecastPoint,
} from "@/lib/contracts/rebate-forecast-engine"
import { contractVendorIds } from "@/lib/contracts/contract-vendor-ids"
import { buildAccrualTimelineForContract } from "@/lib/contracts/accrual-timeline/build-timeline"
import { headlineProjection } from "@/lib/contracts/headline-projection"
import { hasSpendDollarTierLadder } from "@/lib/contracts/tier-metric"
import { buildAccrualWindows } from "@/lib/contracts/recompute/accrual-windows"
import { carveOutBasisWhere } from "@/lib/contracts/accrual-spend-filter"
import { normalizeSku } from "@/lib/contracts/normalize-sku"
import { roundToCents } from "@/lib/money/round"
import {
  cogFacilityWhere,
  contractAccrualFacilityIds,
  contractParticipatingFacilityIds,
} from "@/lib/contracts/contract-facility-scope"

function monthKeyOf(d: Date): string {
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`
}

function windowStartMonths(
  contract: { effectiveDate: Date; expirationDate: Date | null },
  term: {
    effectiveStart: Date | null
    effectiveEnd: Date | null
    evaluationPeriod: string | null
  },
  now: Date,
  forecastMonths: number,
): Set<string> {
  const keys = new Set<string>()
  const grid = buildAccrualWindows({
    contractEffectiveDate: contract.effectiveDate,
    contractExpirationDate: contract.expirationDate,
    effectiveStart: term.effectiveStart,
    effectiveEnd: term.effectiveEnd,
    evaluationPeriod: term.evaluationPeriod,
    asOf: now,
  })
  if (!grid) return keys
  const windows = grid.openTail ? [...grid.windows, grid.openTail] : grid.windows
  for (const w of windows) keys.add(monthKeyOf(w.periodStart))
  const width =
    term.evaluationPeriod === "monthly"
      ? 1
      : term.evaluationPeriod === "quarterly"
        ? 3
        : term.evaluationPeriod === "semi_annual"
          ? 6
          : 12
  const last = windows[windows.length - 1]
  if (last && term.evaluationPeriod !== "lifetime") {
    const horizon = new Date(now)
    horizon.setUTCMonth(horizon.getUTCMonth() + forecastMonths + width)
    const cursor = new Date(last.periodStart)
    while (cursor.getTime() < horizon.getTime()) {
      cursor.setUTCMonth(cursor.getUTCMonth() + width)
      keys.add(monthKeyOf(cursor))
    }
  }
  return keys
}

export async function buildRebateForecastForContract(
  contractId: string,
  callerFacilityId: string | null,
  forecastMonths: number,
  now: Date,
): Promise<RebateForecast> {
  const contract = await prisma.contract.findFirstOrThrow({
    where: { id: contractId },
    include: {
      terms: {
        include: { tiers: { orderBy: { tierNumber: "asc" } } },
        orderBy: { createdAt: "asc" },
      },
      productCategory: { select: { name: true } },
      contractFacilities: { select: { facilityId: true } },
      pricingItems: {
        where: { carveOutPercent: { not: null } },
        select: { vendorItemNo: true, carveOutPercent: true },
      },
    },
  })

  const timeline = await buildAccrualTimelineForContract(contract, callerFacilityId)
  const since = new Date(now)
  since.setUTCMonth(since.getUTCMonth() - 24)
  const sinceKey = monthKeyOf(since)
  const nowKey = monthKeyOf(now)
  const historyRows = timeline.rows.filter(
    (r) => !("isPeriodSubtotal" in r && r.isPeriodSubtotal) && r.month >= sinceKey && r.month <= nowKey,
  )
  const history: RebateForecastPoint[] = historyRows.map((r) => ({
    period: r.month,
    spend: roundToCents(r.spend),
    isForecast: false,
    cumulativeYtdSpend: roundToCents(r.cumulativeSpend),
    achievedTier: r.tierAchieved,
    achievedRatePct: r.rebatePercent,
    rebateForPeriod: roundToCents(r.accruedAmount),
  }))

  const spendTerm = contract.terms.find((t) => hasSpendDollarTierLadder(t))
  const spendState = spendTerm
    ? (timeline.openPeriods.find((p) => p.termId === spendTerm.id) ?? null)
    : null
  const facilityIds = callerFacilityId
    ? contractAccrualFacilityIds(contract, callerFacilityId)
    : contractParticipatingFacilityIds(contract)

  let carveOutRate = 0
  if (contract.pricingItems.length > 0 && facilityIds.length > 0) {
    const rateBySku = new Map<string, number>()
    for (const p of contract.pricingItems) {
      if (p.carveOutPercent != null) rateBySku.set(normalizeSku(p.vendorItemNo), Number(p.carveOutPercent))
    }
    const basis = await prisma.cOGRecord.findMany({
      where: {
        ...cogFacilityWhere(facilityIds),
        ...carveOutBasisWhere(contract.id, contractVendorIds(contract)),
        transactionDate: { gte: since, lte: now },
      },
      select: { extendedPrice: true, vendorItemNo: true },
    })
    let total = 0
    let carved = 0
    for (const r of basis) {
      const spend = Number(r.extendedPrice ?? 0)
      total += spend
      const rate = rateBySku.get(normalizeSku(r.vendorItemNo))
      if (rate !== undefined) carved += spend * rate
    }
    carveOutRate = total > 0 ? carved / total : 0
  }

  const result = computeRebateForecast({
    monthlySpend: new Map(history.map((p) => [p.period, p.spend])),
    terms: contract.terms.map((t) => ({ termType: t.termType, tiers: t.tiers })),
    forecastMonths,
    carveOutEffectiveRate: spendTerm ? 0 : carveOutRate,
    carveOutAddOnRate: spendTerm ? carveOutRate : 0,
    paidShare: spendState && spendState.qualifyingSpend > 0 ? spendState.share : 1,
    windowStartMonths: spendTerm
      ? windowStartMonths(contract, spendTerm, now, forecastMonths)
      : undefined,
  })

  return serialize({
    ...result,
    history: result.history.length > 0 ? history : [],
    openPeriodProjected: headlineProjection(contract, timeline.totals.projected, now),
  })
}
