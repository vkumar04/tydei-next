import { prisma } from "@/lib/db"
import { cogFacilityWhere } from "@/lib/contracts/contract-facility-scope"
import {
  noAccrualWrite,
  persistTermAccrualWrite,
  type AccrualWrite,
} from "@/lib/contracts/recompute/accrual-write"
import type { RebateTier } from "@/lib/rebates/engine/types"
import { determineTier } from "@/lib/rebates/engine/shared/determine-tier"
import { fixedTierPayout } from "@/lib/rebates/engine/shared/fixed-tier"
import {
  marketShareTierPeriodPayment,
  thresholdPaidSpendBase,
  thresholdTierPayout,
} from "@/lib/contracts/threshold-tier-payout"
import {
  expandCategoriesToCogVariants,
  thresholdTermCategoryNames,
} from "@/lib/contracts/cog-category-filter"
import { facilityCogCategoryUniverse } from "@/lib/contracts/cog-category-universe"
import {
  accrualSpendWhere,
  excludeCarvedOutSpend,
  isCarvedOutSpendRow,
  type CarveOutSpendExclusion,
} from "@/lib/contracts/accrual-spend-filter"
import { AUTO_THRESHOLD_PREFIX } from "@/lib/contracts/recompute/auto-accrual-prefixes"
import {
  loadPreservedCollectedPeriods,
  reconcileWithCollected,
  termAccrualWipe,
  type AccrualCandidate,
} from "@/lib/contracts/recompute/preserved-collected"
import {
  buildAccrualWindows,
  evaluationWidthMonths,
  stubWindowNote,
  type AccrualWindow,
} from "@/lib/contracts/recompute/accrual-windows"

export type ThresholdMetric = "complianceRate" | "currentMarketShare"

interface ThresholdRebateTermLike {
  id: string
  evaluationPeriod: string | null
  effectiveStart: Date | null
  effectiveEnd: Date | null
  termType?: string | null
  vendorId?: string | null
  vendorIds?: string[] | null
  categoryName?: string | null
  appliesTo?: string | null
  categories?: string[]
  growthOnly?: boolean | null
  spendBaseline?: number | null
  tiers: Array<{
    tierNumber: number
    tierName: string | null
    spendMin: unknown
    spendMax: unknown
    rebateValue: unknown
    rebateType?: string | null
  }>
}

export type ThresholdEvaluationWindow = AccrualWindow

export function buildThresholdEvaluationWindows(input: {
  contractEffectiveDate: Date
  contractExpirationDate: Date
  effectiveStart: Date | null
  effectiveEnd: Date | null
  evaluationPeriod: string | null
  today?: Date
}): {
  start: Date
  end: Date
  windows: ThresholdEvaluationWindow[]
  openTail: ThresholdEvaluationWindow | null
} | null {
  const grid = buildAccrualWindows({
    contractEffectiveDate: input.contractEffectiveDate,
    contractExpirationDate: input.contractExpirationDate,
    effectiveStart: input.effectiveStart,
    effectiveEnd: input.effectiveEnd,
    evaluationPeriod: input.evaluationPeriod,
    asOf: input.today,
  })
  if (!grid) return null
  return {
    start: grid.start,
    end: grid.end,
    windows: grid.windows,
    openTail: grid.openTail,
  }
}

export async function computePerPeriodMarketShare(input: {
  facilityId: string | readonly string[]
  vendorIds: string[]
  scopedCategoryNames: string[]
  windows: ReadonlyArray<{ periodStart: Date; periodEnd: Date }>
  queryStart?: Date
  queryEnd?: Date
  contractId?: string
  carveOutExclusion?: CarveOutSpendExclusion | null
}): Promise<
  Array<{
    share: number
    vendorSpend: number
    marketSpend: number
    vendorQuantity: number
    contractSpend: number
    contractQuantity: number
    qualifyingContractSpend: number
  }>
> {
  const { facilityId, vendorIds, scopedCategoryNames, windows } = input
  if (windows.length === 0) return []
  const queryStart =
    input.queryStart ??
    new Date(Math.min(...windows.map((w) => w.periodStart.getTime())))
  const queryEnd =
    input.queryEnd ??
    new Date(Math.max(...windows.map((w) => w.periodEnd.getTime())))

  const where = await marketShareCogWhere({
    facilityId,
    vendorIds,
    scopedCategoryNames,
    from: queryStart,
    to: queryEnd,
  })
  const categoryFilter = where.categoryFilter
  const [vendorRows, facilityRows, contractRows] = await Promise.all([
    prisma.cOGRecord.findMany({
      where: where.vendor,
      select: { transactionDate: true, extendedPrice: true, quantity: true },
    }),
    prisma.cOGRecord.findMany({
      where: where.market,
      select: { transactionDate: true, extendedPrice: true },
    }),
    input.contractId
      ? prisma.cOGRecord.findMany({
          where: {
            ...cogFacilityWhere(facilityId),
            ...accrualSpendWhere({ id: input.contractId, vendorIds }),
            transactionDate: { gte: queryStart, lte: queryEnd },
            ...categoryFilter,
          },
          select: {
            transactionDate: true,
            extendedPrice: true,
            quantity: true,
            vendorItemNo: true,
          },
        })
      : Promise.resolve(
          [] as Array<{
            transactionDate: Date
            extendedPrice: unknown
            quantity: unknown
            vendorItemNo: string | null
          }>,
        ),
  ])
  const paidContractRows = excludeCarvedOutSpend(
    contractRows,
    input.carveOutExclusion ?? null,
  )
  const sumField = (
    rows: ReadonlyArray<{ transactionDate: Date; extendedPrice?: unknown; quantity?: unknown }>,
    ps: Date,
    pe: Date,
    field: "extendedPrice" | "quantity",
  ): number => {
    let s = 0
    for (const row of rows) {
      const t = row.transactionDate.getTime()
      if (t < ps.getTime() || t > pe.getTime()) continue
      const v = row[field]
      s += v == null ? 0 : Number(v)
    }
    return s
  }
  return windows.map((w) => {
    const vendorSpend = sumField(vendorRows, w.periodStart, w.periodEnd, "extendedPrice")
    const marketSpend = sumField(facilityRows, w.periodStart, w.periodEnd, "extendedPrice")
    const vendorQuantity = sumField(vendorRows, w.periodStart, w.periodEnd, "quantity")
    return {
      share: marketSpend > 0 ? (vendorSpend / marketSpend) * 100 : 0,
      vendorSpend,
      marketSpend,
      vendorQuantity,
      contractSpend: sumField(paidContractRows, w.periodStart, w.periodEnd, "extendedPrice"),
      contractQuantity: sumField(paidContractRows, w.periodStart, w.periodEnd, "quantity"),
      qualifyingContractSpend: sumField(contractRows, w.periodStart, w.periodEnd, "extendedPrice"),
    }
  })
}

async function marketShareCogWhere(input: {
  facilityId: string | readonly string[]
  vendorIds: readonly string[]
  scopedCategoryNames: string[]
  from: Date
  to: Date
}) {
  const categoryFilter = await buildScopedCategoryFilter(
    input.facilityId,
    input.scopedCategoryNames,
  )
  const market = {
    ...cogFacilityWhere(input.facilityId),
    transactionDate: { gte: input.from, lte: input.to },
    ...categoryFilter,
  }
  return {
    categoryFilter,
    market,
    vendor: { ...market, vendorId: { in: [...input.vendorIds] } },
  }
}

export async function computeWindowMarketShare(input: {
  facilityId: string | readonly string[]
  vendorIds: readonly string[]
  scopedCategoryNames: string[]
  periodStart: Date
  periodEnd: Date
}): Promise<number> {
  const where = await marketShareCogWhere({
    facilityId: input.facilityId,
    vendorIds: input.vendorIds,
    scopedCategoryNames: input.scopedCategoryNames,
    from: input.periodStart,
    to: input.periodEnd,
  })
  const [vendor, market] = await Promise.all([
    prisma.cOGRecord.aggregate({ where: where.vendor, _sum: { extendedPrice: true } }),
    prisma.cOGRecord.aggregate({ where: where.market, _sum: { extendedPrice: true } }),
  ])
  const vendorSpend = Number(vendor._sum.extendedPrice ?? 0)
  const marketSpend = Number(market._sum.extendedPrice ?? 0)
  return marketSpend > 0 ? (vendorSpend / marketSpend) * 100 : 0
}

async function buildScopedCategoryFilter(
  facilityId: string | readonly string[],
  scopedCategoryNames: string[],
): Promise<Record<string, never> | { category: { in: string[] } }> {
  if (scopedCategoryNames.length === 0) return {}
  const universe = await facilityCogCategoryUniverse(facilityId)
  return {
    category: {
      in: expandCategoriesToCogVariants(scopedCategoryNames, universe),
    },
  }
}

export async function computeThresholdAccrualForTerm(input: {
  contractId: string
  facilityId: string
  facilityIds?: readonly string[]
  contractEffectiveDate: Date
  contractExpirationDate: Date
  asOf?: Date
  metric: ThresholdMetric
  metricValue: number | null
  isTieIn?: boolean
  term: ThresholdRebateTermLike
  carveOutExclusion?: CarveOutSpendExclusion | null
}): Promise<AccrualWrite> {
  const { contractId, facilityId, term, isTieIn } = input
  const scopeFacilityIds = input.facilityIds ?? [facilityId]

  const metricValue =
    input.metricValue != null
      ? input.metricValue
      : input.metric === "currentMarketShare"
        ? 0
        : null

  if (metricValue == null || metricValue < 0) {
    return noAccrualWrite()
  }

  const growthBaselinePerPeriod =
    term.growthOnly === true &&
    term.spendBaseline != null &&
    term.spendBaseline > 0
      ? term.spendBaseline * (evaluationWidthMonths(term.evaluationPeriod) / 12)
      : 0
  const paidSpendBase = (
    qualifyingSpend: number,
    paidSpend: number,
    coverage: number,
  ): number =>
    thresholdPaidSpendBase({ qualifyingSpend, paidSpend, quantity: 0, coverage, growthBaselinePerPeriod })

  const grid = buildThresholdEvaluationWindows({
    contractEffectiveDate: input.contractEffectiveDate,
    contractExpirationDate: input.contractExpirationDate,
    effectiveStart: term.effectiveStart,
    effectiveEnd: term.effectiveEnd,
    evaluationPeriod: term.evaluationPeriod,
    today: input.asOf,
  })
  if (!grid) {
    return noAccrualWrite()
  }
  const { start, end } = grid

  const tiers: RebateTier[] = term.tiers
    .map((t) => ({
      tierNumber: t.tierNumber,
      tierName: t.tierName,
      thresholdMin: Number(t.spendMin ?? 0),
      thresholdMax:
        t.spendMax === null || t.spendMax === undefined
          ? null
          : Number(t.spendMax),
      rebateValue: thresholdTierPayout(t, contractId, "recompute-threshold-accrual"),
    }))
    .sort((a, b) => a.thresholdMin - b.thresholdMin)
  if (tiers.length === 0) return noAccrualWrite()

  const isPerPeriodMarketShare =
    input.metric === "currentMarketShare" &&
    term.termType === "market_share" &&
    (term.vendorIds?.length || term.vendorId)

  const achieved = determineTier(metricValue, tiers, "EXCLUSIVE")
  const flatPerPeriodPayment = achieved ? achieved.rebateValue : 0

  const achievedRawTier = achieved
    ? term.tiers.find((t) => t.tierNumber === achieved.tierNumber)
    : null
  const isMarketSharePercentOfSpend =
    term.termType === "market_share" &&
    achievedRawTier?.rebateType === "percent_of_spend"
  const percentFraction = isMarketSharePercentOfSpend
    ? Number(achievedRawTier?.rebateValue ?? 0)
    : 0

  type BucketResult = {
    window: AccrualWindow
    periodPayment: number
    spendInScope: number
    unitsInScope: number
  }
  const results: BucketResult[] = grid.windows.map((w) => ({
    window: w,
    periodPayment: flatPerPeriodPayment,
    spendInScope: 0,
    unitsInScope: 0,
  }))

  const scopedCategoryNames = thresholdTermCategoryNames(term, term.categoryName)
  const termScopeVendorIds = term.vendorIds ?? (term.vendorId ? [term.vendorId] : [])

  const perBucketShare = new Map<
    number,
    { share: number; tierNumber: number }
  >()
  if (isPerPeriodMarketShare && results.length > 0) {
    const vendorIdSet = term.vendorIds ?? (term.vendorId ? [term.vendorId] : [])
    const windowShares = await computePerPeriodMarketShare({
      facilityId: scopeFacilityIds,
      vendorIds: vendorIdSet,
      scopedCategoryNames,
      windows: grid.windows,
      queryStart: start,
      queryEnd: end,
      contractId,
      carveOutExclusion: input.carveOutExclusion ?? null,
    })
    for (let i = 0; i < results.length; i++) {
      const r = results[i]
      const {
        share: windowShare,
        contractSpend,
        contractQuantity,
        qualifyingContractSpend,
      } = windowShares[i]
      const windowAchieved = determineTier(windowShare, tiers, "EXCLUSIVE")
      perBucketShare.set(i, {
        share: windowShare,
        tierNumber: windowAchieved?.tierNumber ?? 0,
      })
      r.spendInScope = contractSpend
      r.unitsInScope = contractQuantity
      if (!windowAchieved) {
        r.periodPayment = 0
        continue
      }
      const windowRawTier = term.tiers.find(
        (t) => t.tierNumber === windowAchieved.tierNumber,
      ) ?? { rebateValue: windowAchieved.rebateValue, rebateType: null }
      r.periodPayment = marketShareTierPeriodPayment(
        windowRawTier,
        {
          qualifyingSpend: qualifyingContractSpend,
          paidSpend: contractSpend,
          quantity: contractQuantity,
          coverage: r.window.coverage,
          growthBaselinePerPeriod,
        },
        contractId,
        "recompute-threshold-accrual",
      )
    }
  } else if (isMarketSharePercentOfSpend && term.vendorId && results.length > 0) {
    const categoryFilter = await buildScopedCategoryFilter(
      scopeFacilityIds,
      scopedCategoryNames,
    )
    const cogRows = await prisma.cOGRecord.findMany({
      where: {
        ...cogFacilityWhere(scopeFacilityIds),
        ...accrualSpendWhere({ id: contractId, vendorIds: termScopeVendorIds }),
        transactionDate: { gte: start, lte: end },
        ...categoryFilter,
      },
      select: { transactionDate: true, extendedPrice: true, vendorItemNo: true },
    })
    const exclusion = input.carveOutExclusion ?? null
    for (const r of results) {
      let qualifyingSum = 0
      let paidSum = 0
      for (const row of cogRows) {
        const t = row.transactionDate.getTime()
        if (t < r.window.periodStart.getTime() || t > r.window.periodEnd.getTime()) continue
        const dollars = row.extendedPrice == null ? 0 : Number(row.extendedPrice)
        qualifyingSum += dollars
        if (!isCarvedOutSpendRow(row, exclusion)) paidSum += dollars
      }
      r.spendInScope = paidSum
      r.periodPayment =
        paidSpendBase(qualifyingSum, paidSum, r.window.coverage) * percentFraction
    }
  } else if (achieved && results.length > 0) {
    const categoryFilter = await buildScopedCategoryFilter(
      scopeFacilityIds,
      scopedCategoryNames,
    )
    const cogRows = await prisma.cOGRecord.findMany({
      where: {
        ...cogFacilityWhere(scopeFacilityIds),
        ...accrualSpendWhere({ id: contractId, vendorIds: termScopeVendorIds }),
        transactionDate: { gte: start, lte: end },
        ...categoryFilter,
      },
      select: { transactionDate: true, extendedPrice: true },
    })
    for (const r of results) {
      let windowSpend = 0
      for (const row of cogRows) {
        const t = row.transactionDate.getTime()
        if (t < r.window.periodStart.getTime() || t > r.window.periodEnd.getTime()) continue
        windowSpend += row.extendedPrice == null ? 0 : Number(row.extendedPrice)
      }
      r.spendInScope = windowSpend
      r.periodPayment = fixedTierPayout(flatPerPeriodPayment, windowSpend)
    }
  }

  const termPrefix = `${AUTO_THRESHOLD_PREFIX} term:${term.id}`
  const wipe = termAccrualWipe({ contractId, termPrefix, termId: term.id, isTieIn })

  const preservedCollected = await loadPreservedCollectedPeriods({
    contractId,
    termIds: [term.id],
    legacyNotesPrefix: termPrefix,
    legacyTermId: term.id,
    isTieIn,
  })

  const candidates: AccrualCandidate[] = results.map((r, i) => {
    const payment = Math.max(0, r.periodPayment)
    const windowInfo = perBucketShare.get(i)
    const noteMetric = windowInfo
      ? `${input.metric}=${windowInfo.share.toFixed(1)}% (period) · tier ${windowInfo.tierNumber}`
      : `${input.metric}=${metricValue.toFixed(1)}% · tier ${achieved?.tierNumber ?? 0}`
    const body =
      isMarketSharePercentOfSpend || windowInfo
        ? `${termPrefix} · ${noteMetric} · spend=$${r.spendInScope.toFixed(2)} · units=${r.unitsInScope} → $${payment.toFixed(2)}`
        : `${termPrefix} · ${noteMetric} · $${payment.toFixed(2)}`
    return {
      termId: term.id,
      periodStart: r.window.periodStart,
      periodEnd: r.window.periodEnd,
      rebateEarned: payment,
      emit: payment > 0,
      row: {
        contractId,
        facilityId,
        rebateEarned: payment,
        rebateCollected: isTieIn ? payment : 0,
        payPeriodStart: r.window.periodStart,
        payPeriodEnd: r.window.periodEnd,
        collectionDate: isTieIn ? r.window.periodEnd : null,
        notes: `${body}${stubWindowNote(r.window)}`,
      },
    }
  })

  const { rows, sumEarned } = reconcileWithCollected(candidates, preservedCollected, input.asOf)
  return { wipe, rows, sumEarned }
}

export async function recomputeThresholdAccrualForTerm(
  input: Parameters<typeof computeThresholdAccrualForTerm>[0],
): Promise<{ inserted: number; sumEarned: number }> {
  return persistTermAccrualWrite(input.contractId, await computeThresholdAccrualForTerm(input))
}
