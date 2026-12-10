import { prisma } from "@/lib/db"
import {
  cogFacilityWhere,
  contractAccrualFacilityIds,
  contractParticipatingFacilityIds,
} from "@/lib/contracts/contract-facility-scope"
import { buildMonthlyAccruals, growthBaselineOptions } from "@/lib/contracts/accrual"
import type { RebateMethodName } from "@/lib/rebates/calculate"
import { contractTypeEarnsRebates } from "@/lib/contract-definitions"
import { serialize } from "@/lib/serialize"
import {
  buildCategoryWhereClause,
  buildUnionCategoryWhereClause,
} from "@/lib/contracts/cog-category-filter"
import { facilityCogCategoryUniverse } from "@/lib/contracts/cog-category-universe"
import {
  effectiveSpendBasis,
  excludeCarvedOutSpend,
  spendBasisWhere,
  type SpendBasis,
  latestSpendDateWithin,
  loadCarveOutSpendExclusion,
  spendWithin,
} from "@/lib/contracts/accrual-spend-filter"
import {
  AUTO_ACCRUAL_PREFIX,
  AUTO_ACCRUAL_PREFIXES,
  AUTO_CARVE_OUT_PREFIX,
  AUTO_TRUE_UP_PREFIX,
} from "@/lib/contracts/recompute/auto-accrual-prefixes"
import { computeCarveOutOpenPeriodProjection } from "@/lib/contracts/recompute/carve-out"
import { contractVendorIds } from "@/lib/contracts/contract-vendor-ids"
import { Prisma } from "@/lib/generated/prisma/client"
import { accrualWindowEnd } from "@/lib/contracts/recompute/accrual-windows"
import { hasSpendDollarTierLadder } from "@/lib/contracts/tier-metric"
import { applyEvaluationRebudget } from "./evaluation-rebudget"
import { computeMarketShareDisplayForContract } from "./market-share-display"
import { buildMonthlySpendSeriesFromCogRows } from "./month-buckets"
import { buildOverlayOnlyTimeline } from "./overlay-only-path"
import { assembleTimelineRows } from "./assemble-rows"
import { buildTermConfigs } from "./term-configs"
import { buildVolumeSeriesState } from "./volume-series"
import { withTimelineTotals } from "./timeline-totals"
import type { AccrualContract, OverlayRebateRow, PerTermResult } from "./types"
import type {
  ClosedPeriodTermSpend,
  OpenPeriodTermProjection,
  TermTierPeriod,
} from "@/lib/contracts/open-period-payable"
import { escapedStartsWith } from "@/lib/db/insensitive-equals"

async function carveOutProjectionRows(
  contract: AccrualContract,
  facilityIds: readonly string[],
  asOf: Date,
): Promise<OverlayRebateRow[]> {
  const out: OverlayRebateRow[] = []
  for (const term of contract.terms) {
    if (term.termType !== "carve_out") continue
    const projection = await computeCarveOutOpenPeriodProjection({
      contractId: contract.id,
      vendorIds: contractVendorIds(contract),
      facilityIds,
      contractEffectiveDate: contract.effectiveDate,
      contractExpirationDate: contract.expirationDate,
      term,
      asOf,
    })
    if (!projection) continue
    out.push({
      rebateEarned: new Prisma.Decimal(projection.amount.toFixed(2)),
      payPeriodEnd: projection.periodEnd,
      notes: `${AUTO_CARVE_OUT_PREFIX} term:${projection.termId} · projected open period`,
    })
  }
  return out
}

export async function buildAccrualTimelineForContract(
  contract: AccrualContract,
  callerFacilityId: string | null,
  options: { asOf?: Date; spendBasis: SpendBasis },
) {
  const asOf = options.asOf ?? new Date()
  const spendBasis = effectiveSpendBasis(options.spendBasis, callerFacilityId)
  const facilityIds = callerFacilityId
    ? contractAccrualFacilityIds(contract, callerFacilityId)
    : contractParticipatingFacilityIds(contract)
  const result = await buildAccrualTimelineRows(contract, facilityIds, asOf, spendBasis)
  if (facilityIds.length === 0 || !contractTypeEarnsRebates(contract.contractType)) {
    return withTimelineTotals(result, [], asOf)
  }
  const ledger = await prisma.rebate.findMany({
    where: { contractId: contract.id },
    select: { rebateEarned: true, payPeriodEnd: true },
  })
  return withTimelineTotals(result, ledger, asOf)
}

async function buildAccrualTimelineRows(
  contract: AccrualContract,
  facilityIds: readonly string[],
  asOf: Date,
  spendBasis: SpendBasis,
) {
  const spendScope = { id: contract.id, vendorIds: contractVendorIds(contract) }
  const isVolumeRebate = contract.terms.some(
    (t) => t.termType === "volume_rebate",
  )

  if (facilityIds.length === 0) {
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
      openPeriods: [] as OpenPeriodTermProjection[],
      lastClosedPeriods: [] as ClosedPeriodTermSpend[],
      tierPeriods: [] as TermTierPeriod[],
    })
  }

  if (!contractTypeEarnsRebates(contract.contractType)) {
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
      openPeriods: [] as OpenPeriodTermProjection[],
      lastClosedPeriods: [] as ClosedPeriodTermSpend[],
      tierPeriods: [] as TermTierPeriod[],
    })
  }

  const VOLUME_WALK_TERM_TYPES = new Set([
    "volume_rebate",
    "rebate_per_use",
    "capitated_pricing_rebate",
  ])
  const termsWithTiers = contract.terms.filter(
    (t) =>
      hasSpendDollarTierLadder(t) ||
      (VOLUME_WALK_TERM_TYPES.has(t.termType) && t.tiers.length > 0),
  )
  const OVERLAY_TERM_TYPES = new Set([
    "carve_out",
    "market_share",
    "compliance_rebate",
    "volume_rebate",
    "rebate_per_use",
    "capitated_pricing_rebate",
    "po_rebate",
    "payment_rebate",
  ])
  const overlayTermIds = contract.terms
    .filter((t) => OVERLAY_TERM_TYPES.has(t.termType))
    .map((t) => t.id)
  const persistedOverlayRows =
    overlayTermIds.length > 0
      ? await prisma.rebate.findMany({
          where: {
            contractId: contract.id,
            OR: [
              ...AUTO_ACCRUAL_PREFIXES.filter(
                (p) => p !== AUTO_ACCRUAL_PREFIX && p !== AUTO_TRUE_UP_PREFIX,
              ).map((p) => ({ notes: escapedStartsWith(p) })),
              {
                notes: escapedStartsWith(AUTO_TRUE_UP_PREFIX),
                termId: { in: overlayTermIds },
              },
            ],
          },
          select: { rebateEarned: true, payPeriodEnd: true, notes: true },
        })
      : []
  const overlayRebateRows = [
    ...persistedOverlayRows,
    ...(await carveOutProjectionRows(contract, facilityIds, asOf)),
  ]
  const end = accrualWindowEnd(contract.expirationDate, asOf)
  const carveOutExclusion = await loadCarveOutSpendExclusion(
    contract.id,
    contract.terms,
  )

  const marketShareDisplay = await computeMarketShareDisplayForContract(
    contract,
    facilityIds,
    asOf,
  )

  if (termsWithTiers.length === 0) {
    const overlayOnly = await buildOverlayOnlyTimeline({
      contract,
      facilityIds,
      isVolumeRebate,
      OVERLAY_TERM_TYPES,
      overlayRebateRows,
      end,
      marketShareDisplay,
      carveOutExclusion,
      asOf,
      spendBasis,
    })
    return {
      ...overlayOnly,
      openPeriods: [] as OpenPeriodTermProjection[],
      lastClosedPeriods: [] as ClosedPeriodTermSpend[],
      tierPeriods: [] as TermTierPeriod[],
    }
  }

  const termConfigs = buildTermConfigs(termsWithTiers)

  const method: RebateMethodName =
    (termsWithTiers[0].rebateMethod ?? "cumulative") as RebateMethodName

  const termScopes = termsWithTiers.map((term) => ({
    appliesTo: term.appliesTo,
    categories: term.categories,
  }))
  const cogCategoryUniverse = await facilityCogCategoryUniverse(facilityIds)
  const unionCategoryWhere = buildUnionCategoryWhereClause(
    termScopes,
    cogCategoryUniverse,
  )

  const cogRecords = await prisma.cOGRecord.findMany({
    where: {
      ...cogFacilityWhere(facilityIds),
      ...spendBasisWhere(spendBasis, spendScope),
      transactionDate: {
        gte: contract.effectiveDate,
        lte: end,
      },
      ...unionCategoryWhere,
    },
    select: {
      transactionDate: true,
      extendedPrice: true,
      category: true,
      vendorItemNo: true,
    },
  })
  const paidCogRecords = excludeCarvedOutSpend(cogRecords, carveOutExclusion)

  const unionSpendSeries = buildMonthlySpendSeriesFromCogRows(
    cogRecords,
    unionCategoryWhere,
    contract.effectiveDate,
    end,
  )
  const unionSpendByMonth = new Map(
    unionSpendSeries.map((s) => [s.month, s.spend]),
  )

  const perTermResults: PerTermResult[] = termsWithTiers.map((term, idx) => {
    const termScope = { appliesTo: term.appliesTo, categories: term.categories }
    const termCategoryWhere = buildCategoryWhereClause(
      termScope,
      cogCategoryUniverse,
    )
    const series = buildMonthlySpendSeriesFromCogRows(
      cogRecords,
      termCategoryWhere,
      contract.effectiveDate,
      end,
    )
    const rows = buildMonthlyAccruals(
      series,
      termConfigs[idx].tiers,
      termConfigs[idx].method,
      termConfigs[idx].evaluationPeriod,
      termConfigs[idx].evaluationPeriod === "monthly"
        ? growthBaselineOptions(termConfigs[idx])
        : undefined,
    )
    const categoryIn = termCategoryWhere.category?.in ?? null
    const categorySet = categoryIn ? new Set(categoryIn) : null
    return {
      termIndex: idx,
      series,
      rows,
      config: termConfigs[idx],
      spendInRange: (from: Date, to: Date) =>
        spendWithin(cogRecords, categorySet, from, to),
      paidSpendInRange: (from: Date, to: Date) =>
        spendWithin(paidCogRecords, categorySet, from, to),
      latestSpendInRange: (from: Date, to: Date) =>
        latestSpendDateWithin(cogRecords, categorySet, from, to),
    }
  })

  applyEvaluationRebudget({ perTermResults, termsWithTiers, contract, end, asOf })

  const monthsTimeline =
    perTermResults[0]?.series.map((s) => s.month) ?? []

  const {
    volumeByMonth,
    inProgressVolumeByTermMonth,
    volumeDisplayByTermMonth,
  } = await buildVolumeSeriesState({
    contract,
    facilityIds,
    end,
    isVolumeRebate,
    termsWithTiers,
    cogCategoryUniverse,
    overlayRebateRows,
    carveOutExclusion,
    asOf,
    spendBasis,
  })

  const openPeriods = perTermResults.flatMap((r) =>
    r.openPeriod && hasSpendDollarTierLadder(termsWithTiers[r.termIndex])
      ? [r.openPeriod]
      : [],
  )

  const assembled = assembleTimelineRows({
    contract,
    termsWithTiers,
    VOLUME_WALK_TERM_TYPES,
    termConfigs,
    method,
    monthsTimeline,
    unionSpendByMonth,
    perTermResults,
    volumeByMonth,
    inProgressVolumeByTermMonth,
    volumeDisplayByTermMonth,
    overlayRebateRows,
    marketShareDisplay,
    isVolumeRebate,
    asOf,
  })
  const lastClosedPeriods = perTermResults.flatMap((r) =>
    r.lastClosedPeriod && hasSpendDollarTierLadder(termsWithTiers[r.termIndex])
      ? [r.lastClosedPeriod]
      : [],
  )

  const tierPeriods: TermTierPeriod[] = perTermResults.flatMap((r) => {
    if (!hasSpendDollarTierLadder(termsWithTiers[r.termIndex])) return []
    const open = r.openPeriod
    return [
      ...(r.closedTierPeriods ?? []),
      ...(open
        ? [
            {
              termId: open.termId,
              periodStart: open.periodStart,
              periodEnd: open.periodEnd,
              tierSpend: open.tierSpend,
              tierAchieved: open.tierAchieved,
              open: true,
            },
          ]
        : []),
    ]
  })

  return { ...assembled, openPeriods, lastClosedPeriods, tierPeriods }
}
