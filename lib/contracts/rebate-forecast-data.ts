import { prisma } from "@/lib/db"
import { serialize } from "@/lib/serialize"
import {
  computeRebateForecast,
  forecastSpendTerm,
  type RebateForecast,
} from "@/lib/contracts/rebate-forecast-engine"
import { contractVendorIds } from "@/lib/contracts/contract-vendor-ids"
import { buildAccrualTimelineForContract } from "@/lib/contracts/accrual-timeline/build-timeline"
import { headlineProjection } from "@/lib/contracts/headline-projection"
import { hasSpendDollarTierLadder } from "@/lib/contracts/tier-metric"
import { buildAccrualWindows } from "@/lib/contracts/recompute/accrual-windows"
import {
  carveOutBasisWhere,
  carveOutSpendExclusionFrom,
  isCarvedOutSpendRow,
  spendBasisForCaller,
  type CarveOutTermWindow,
} from "@/lib/contracts/accrual-spend-filter"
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

export function forecastCarveOutRate(input: {
  terms: readonly CarveOutTermWindow[]
  pricingItems: readonly { vendorItemNo: string | null; carveOutPercent: unknown }[]
  basisRows: readonly {
    extendedPrice: unknown
    vendorItemNo: string | null
    transactionDate: Date | null
  }[]
}): number {
  const carvedPricing = input.pricingItems.filter((p) => p.carveOutPercent != null)
  const exclusion = carveOutSpendExclusionFrom(
    input.terms,
    carvedPricing.map((p) => p.vendorItemNo),
  )
  if (!exclusion) return 0
  const rateBySku = new Map<string, number>()
  for (const p of carvedPricing) {
    rateBySku.set(normalizeSku(p.vendorItemNo), Number(p.carveOutPercent))
  }
  let total = 0
  let carved = 0
  for (const r of input.basisRows) {
    const spend = Number(r.extendedPrice ?? 0)
    total += spend
    if (!isCarvedOutSpendRow(r, exclusion)) continue
    carved += spend * (rateBySku.get(normalizeSku(r.vendorItemNo)) ?? 0)
  }
  return total > 0 ? carved / total : 0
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

  const timeline = await buildAccrualTimelineForContract(contract, callerFacilityId, {
    asOf: now,
    spendBasis: spendBasisForCaller(callerFacilityId),
  })
  const since = new Date(now)
  since.setUTCMonth(since.getUTCMonth() - 24)
  const sinceKey = monthKeyOf(since)
  const nowKey = monthKeyOf(now)
  const historyRows = timeline.rows.filter(
    (r) => !("isPeriodSubtotal" in r && r.isPeriodSubtotal) && r.month >= sinceKey && r.month <= nowKey,
  )
  const monthlySpend = new Map(historyRows.map((r) => [r.month, roundToCents(r.spend)]))

  const openTermIds = new Set(timeline.openPeriods.map((p) => p.termId))
  const chosen = forecastSpendTerm(contract.terms, openTermIds)
  const spendTerm = chosen && hasSpendDollarTierLadder(chosen) ? chosen : null
  const spendState = spendTerm
    ? (timeline.openPeriods.find((p) => p.termId === spendTerm.id) ?? null)
    : null
  const facilityIds = callerFacilityId
    ? contractAccrualFacilityIds(contract, callerFacilityId)
    : contractParticipatingFacilityIds(contract)

  let carveOutRate = 0
  const hasCarveOutScope =
    carveOutSpendExclusionFrom(
      contract.terms,
      contract.pricingItems.map((p) => p.vendorItemNo),
    ) !== null
  if (hasCarveOutScope && facilityIds.length > 0) {
    const basis = await prisma.cOGRecord.findMany({
      where: {
        ...cogFacilityWhere(facilityIds),
        ...carveOutBasisWhere(contract.id, contractVendorIds(contract)),
        transactionDate: { gte: since, lte: now },
      },
      select: { extendedPrice: true, vendorItemNo: true, transactionDate: true },
    })
    carveOutRate = forecastCarveOutRate({
      terms: contract.terms,
      pricingItems: contract.pricingItems,
      basisRows: basis,
    })
  }

  const result = computeRebateForecast({
    monthlySpend,
    terms: contract.terms.map((t) => ({ id: t.id, termType: t.termType, tiers: t.tiers })),
    openTermIds,
    forecastMonths,
    carveOutEffectiveRate: spendTerm ? 0 : carveOutRate,
    carveOutAddOnRate: spendTerm ? carveOutRate : 0,
    paidShare: spendState?.share ?? 1,
    windowStartMonths: spendTerm
      ? windowStartMonths(contract, spendTerm, now, forecastMonths)
      : undefined,
  })

  return serialize({
    ...result,
    openPeriodProjected: headlineProjection(contract, timeline.totals.projected, now),
  })
}
