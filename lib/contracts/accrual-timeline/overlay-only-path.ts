import { prisma } from "@/lib/db"
import { cogFacilityWhere } from "@/lib/contracts/contract-facility-scope"
import { serialize } from "@/lib/serialize"
import type { RebateMethodName } from "@/lib/rebates/calculate"
import { buildUnionCategoryWhereClause } from "@/lib/contracts/cog-category-filter"
import { facilityCogCategoryUniverse } from "@/lib/contracts/cog-category-universe"
import { contractVendorIds } from "@/lib/contracts/contract-vendor-ids"
import {
  spendBasisWhere,
  type SpendBasis,
  carveOutBasisWhere,
  isCarvedOutSpendRow,
  type CarveOutSpendExclusion,
} from "@/lib/contracts/accrual-spend-filter"
import { resolveOverlayTierRate } from "@/lib/contracts/tier-rebate-label"
import {
  buildMonthlySpendSeriesFromCogRows,
  periodKeyForEval,
} from "./month-buckets"
import type { MarketShareDisplayData } from "./market-share-display"
import type { AccrualContract, OverlayRebateRow } from "./types"

export async function buildOverlayOnlyTimeline(ctx: {
  contract: AccrualContract
  facilityIds: readonly string[]
  isVolumeRebate: boolean
  OVERLAY_TERM_TYPES: ReadonlySet<string>
  overlayRebateRows: OverlayRebateRow[]
  end: Date
  marketShareDisplay: MarketShareDisplayData | null
  carveOutExclusion: CarveOutSpendExclusion | null
  asOf?: Date
  spendBasis: SpendBasis
}) {
  const {
    contract,
    facilityIds,
    isVolumeRebate,
    OVERLAY_TERM_TYPES,
    overlayRebateRows,
    end,
    marketShareDisplay,
    carveOutExclusion,
  } = ctx

  const overlayTerms = contract.terms.filter((t) =>
    OVERLAY_TERM_TYPES.has(t.termType),
  )
  const thresholdSpendTerms = overlayTerms.filter(
    (t) =>
      t.termType === "market_share" || t.termType === "compliance_rebate",
  )
  const carveOutTerms = overlayTerms.filter(
    (t) => t.termType === "carve_out",
  )

  type EarlyTimelineRow = {
    month: string
    spend: number
    cumulativeSpend: number
    accruedAmount: number
    tierAchieved: number
    rebatePercent: number
    termContributions: Array<{
      termIndex: number
      accruedAmount: number
      tierAchieved: number
      rebatePercent: number
    }>
    volume: number
    achievedRebateType: string | null
    achievedRebateValue: number
    marketSharePercent: number | null
    projectedAmount: number
  }
  const emptyRow = (month: string): EarlyTimelineRow => ({
    month,
    spend: 0,
    cumulativeSpend: 0,
    accruedAmount: 0,
    tierAchieved: 0,
    rebatePercent: 0,
    termContributions: [],
    volume: 0,
    achievedRebateType: null,
    achievedRebateValue: 0,
    marketSharePercent: null,
    projectedAmount: 0,
  })
  const rowByMonth = new Map<string, EarlyTimelineRow>()
  const countedRowIds = new Set<string>()

  if (thresholdSpendTerms.length > 0) {
    const cogCategoryUniverse = await facilityCogCategoryUniverse(facilityIds)
    const unionCategoryWhere = buildUnionCategoryWhereClause(
      thresholdSpendTerms.map((t) => ({
        appliesTo: t.appliesTo,
        categories: t.categories,
      })),
      cogCategoryUniverse,
    )
    const cogRows = await prisma.cOGRecord.findMany({
      where: {
        ...cogFacilityWhere(facilityIds),
        ...spendBasisWhere(ctx.spendBasis, { id: contract.id, vendorIds: contractVendorIds(contract) }),
        transactionDate: { gte: contract.effectiveDate, lte: end },
        ...unionCategoryWhere,
      },
      select: {
        id: true,
        transactionDate: true,
        extendedPrice: true,
        category: true,
        vendorItemNo: true,
      },
    })
    for (const r of cogRows) countedRowIds.add(r.id)
    const series = buildMonthlySpendSeriesFromCogRows(
      cogRows,
      unionCategoryWhere,
      contract.effectiveDate,
      end,
    )
    const hasAnySpend = series.some((s) => s.spend > 0)
    if (hasAnySpend || overlayRebateRows.length > 0) {
      for (const s of series) {
        const row = emptyRow(s.month)
        row.spend = s.spend
        rowByMonth.set(s.month, row)
      }
    }
  }

  if (carveOutTerms.length > 0 && carveOutExclusion) {
    const vendorIds = contractVendorIds(contract)
    const carveCogRows = await prisma.cOGRecord.findMany({
      where: {
        ...cogFacilityWhere(facilityIds),
        transactionDate: { gte: contract.effectiveDate, lte: end },
        ...carveOutBasisWhere(contract.id, vendorIds),
      },
      select: {
        id: true,
        vendorItemNo: true,
        transactionDate: true,
        extendedPrice: true,
      },
    })
    const carvedRows = carveCogRows.filter(
      (r) => !countedRowIds.has(r.id) && isCarvedOutSpendRow(r, carveOutExclusion),
    )
    const carveSeries = buildMonthlySpendSeriesFromCogRows(
      carvedRows,
      {},
      contract.effectiveDate,
      end,
    )
    const hasAnyCarveSpend = carveSeries.some((s) => s.spend > 0)
    if (hasAnyCarveSpend || overlayRebateRows.length > 0) {
      for (const s of carveSeries) {
        const existing = rowByMonth.get(s.month)
        if (existing) {
          existing.spend += s.spend
        } else {
          const row = emptyRow(s.month)
          row.spend = s.spend
          rowByMonth.set(s.month, row)
        }
      }
    }
  }

  const overlayIndexByTermId = new Map(
    overlayTerms.map((t, i) => [t.id, i] as const),
  )
  const earlyTermLabels = overlayTerms.map((t, i) => ({
    termIndex: i,
    termName: t.termName ?? "Rebate term",
    evaluationPeriod: t.evaluationPeriod ?? "annual",
  }))

  const asOf = ctx.asOf ?? new Date()
  for (const cr of overlayRebateRows) {
    if (!cr.payPeriodEnd) continue
    const monthKey = `${cr.payPeriodEnd.getUTCFullYear()}-${String(
      cr.payPeriodEnd.getUTCMonth() + 1,
    ).padStart(2, "0")}`
    const earned = Number(cr.rebateEarned ?? 0)
    const termId = cr.notes?.match(/term:(\S+)/)?.[1] ?? null
    const tierAchieved = Number(cr.notes?.match(/tier (\d+)/)?.[1] ?? 0)
    const overlayTerm = termId
      ? contract.terms.find((t) => t.id === termId)
      : undefined
    const overlayRate = resolveOverlayTierRate(overlayTerm, tierAchieved)
    const termIndex = termId
      ? (overlayIndexByTermId.get(termId) ?? null)
      : null

    let target = rowByMonth.get(monthKey)
    if (!target) {
      target = emptyRow(monthKey)
      rowByMonth.set(monthKey, target)
    }
    target.accruedAmount += earned
    if (cr.payPeriodEnd.getTime() > asOf.getTime()) {
      target.projectedAmount += earned
    }
    if (termIndex !== null && earned > 0) {
      const existing = target.termContributions.find(
        (c) => c.termIndex === termIndex,
      )
      if (existing) {
        existing.accruedAmount += earned
        if (tierAchieved > existing.tierAchieved) {
          existing.tierAchieved = tierAchieved
          existing.rebatePercent = overlayRate
        }
      } else {
        target.termContributions.push({
          termIndex,
          accruedAmount: earned,
          tierAchieved,
          rebatePercent: overlayRate,
        })
      }
    }
    if (
      tierAchieved > target.tierAchieved ||
      (tierAchieved === target.tierAchieved &&
        overlayRate > target.rebatePercent)
    ) {
      const achievedTier = overlayTerm?.tiers.find(
        (t) => t.tierNumber === tierAchieved,
      )
      target.tierAchieved = tierAchieved
      target.rebatePercent = overlayRate
      target.achievedRebateType = achievedTier?.rebateType ?? null
      target.achievedRebateValue = achievedTier
        ? Number(achievedTier.rebateValue)
        : 0
    }
  }

  if (marketShareDisplay) {
    for (const [m, share] of marketShareDisplay.shareByMonth) {
      const row = rowByMonth.get(m)
      if (row) row.marketSharePercent = share
    }
    for (const we of marketShareDisplay.windowEnds) {
      const termIndex = overlayIndexByTermId.get(we.termId)
      if (termIndex === undefined) continue
      let target = rowByMonth.get(we.month)
      if (!target) {
        target = emptyRow(we.month)
        target.marketSharePercent =
          marketShareDisplay.shareByMonth.get(we.month) ?? null
        rowByMonth.set(we.month, target)
      }
      const existing = target.termContributions.find(
        (c) => c.termIndex === termIndex,
      )
      if (existing) continue
      target.termContributions.push({
        termIndex,
        accruedAmount: 0,
        tierAchieved: we.tierAchieved,
        rebatePercent: we.rebatePercent,
      })
      if (
        we.tierAchieved > target.tierAchieved ||
        (we.tierAchieved === target.tierAchieved &&
          we.rebatePercent > target.rebatePercent)
      ) {
        const msTerm = contract.terms.find((t) => t.id === we.termId)
        const achievedTier = msTerm?.tiers.find(
          (t) => t.tierNumber === we.tierAchieved,
        )
        target.tierAchieved = we.tierAchieved
        target.rebatePercent = we.rebatePercent
        target.achievedRebateType = achievedTier?.rebateType ?? null
        target.achievedRebateValue = achievedTier
          ? Number(achievedTier.rebateValue)
          : 0
      }
    }
  }

  const earlyRows = Array.from(rowByMonth.values()).sort((a, b) =>
    a.month < b.month ? -1 : 1,
  )
  if (earlyRows.length === 0) {
    return serialize({
      rows: [],
      method: "cumulative" as RebateMethodName,
      termLabels: [] as Array<{
        termIndex: number
        termName: string
        evaluationPeriod: string
      }>,
      cumulativeReset: "monthly" as const,
      isVolumeRebate,
    })
  }

  const earlyEval: "monthly" | "quarterly" | "semi_annual" | "annual" | "lifetime" =
    overlayTerms.length === 1
      ? overlayTerms[0].evaluationPeriod === "monthly" ||
        overlayTerms[0].evaluationPeriod === "quarterly" ||
        overlayTerms[0].evaluationPeriod === "semi_annual"
        ? overlayTerms[0].evaluationPeriod
        : "annual"
      : "lifetime"
  let earlyRunningCumulative = 0
  let earlyPeriodKey: string | null = null
  for (const r of earlyRows) {
    const pKey = periodKeyForEval(r.month, earlyEval)
    if (pKey !== earlyPeriodKey) {
      earlyPeriodKey = pKey
      earlyRunningCumulative = 0
    }
    earlyRunningCumulative += r.spend
    r.cumulativeSpend = earlyRunningCumulative
  }

  return serialize({
    rows: earlyRows,
    method: (overlayTerms[0]?.rebateMethod ??
      "cumulative") as RebateMethodName,
    termLabels: earlyTermLabels,
    cumulativeReset: earlyEval,
    isVolumeRebate,
  })
}
