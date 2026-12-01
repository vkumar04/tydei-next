import { prisma } from "@/lib/db"
import { buildMonthlyAccruals, growthBaselineOptions } from "@/lib/contracts/accrual"
import type { RebateMethodName } from "@/lib/rebates/calculate"
import { contractTypeEarnsRebates } from "@/lib/contract-definitions"
import { serialize } from "@/lib/serialize"
import {
  buildCategoryWhereClause,
  buildUnionCategoryWhereClause,
} from "@/lib/contracts/cog-category-filter"
import { facilityCogCategoryUniverse } from "@/lib/contracts/cog-category-universe"
import { contractVendorIds } from "@/lib/contracts/contract-vendor-ids"
import { hasSpendDollarTierLadder } from "@/lib/contracts/tier-metric"
import { applyEvaluationRebudget } from "./evaluation-rebudget"
import { computeMarketShareDisplayForContract } from "./market-share-display"
import { buildMonthlySpendSeriesFromCogRows } from "./month-buckets"
import { buildOverlayOnlyTimeline } from "./overlay-only-path"
import { assembleTimelineRows } from "./assemble-rows"
import { buildTermConfigs } from "./term-configs"
import { buildVolumeSeriesState } from "./volume-series"
import type { AccrualContract } from "./types"

export async function buildAccrualTimelineForContract(
  contract: AccrualContract,
  facilityId: string | null,
) {
  const isVolumeRebate = contract.terms.some(
    (t) => t.termType === "volume_rebate",
  )

  if (!facilityId) {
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
  const hasOverlayTerm = contract.terms.some((t) =>
    OVERLAY_TERM_TYPES.has(t.termType),
  )
  const overlayRebateRows = hasOverlayTerm
    ? await prisma.rebate.findMany({
        where: {
          contractId: contract.id,
          OR: [
            { notes: { startsWith: "[auto-carve-out-accrual]" } },
            { notes: { startsWith: "[auto-threshold-accrual]" } },
            { notes: { startsWith: "[auto-volume-accrual]" } },
            { notes: { startsWith: "[auto-po-accrual]" } },
            { notes: { startsWith: "[auto-invoice-accrual]" } },
          ],
        },
        select: { rebateEarned: true, payPeriodEnd: true, notes: true },
      })
    : []
  const end = new Date(
    Math.min(new Date().getTime(), contract.expirationDate.getTime()),
  )

  const marketShareDisplay = await computeMarketShareDisplayForContract(
    contract,
    facilityId,
  )

  if (termsWithTiers.length === 0) {
    return buildOverlayOnlyTimeline({
      contract,
      facilityId,
      isVolumeRebate,
      OVERLAY_TERM_TYPES,
      overlayRebateRows,
      end,
      marketShareDisplay,
    })
  }

  const termConfigs = buildTermConfigs(termsWithTiers)

  const method: RebateMethodName =
    (termsWithTiers[0].rebateMethod ?? "cumulative") as RebateMethodName

  const termScopes = termsWithTiers.map((term) => ({
    appliesTo: term.appliesTo,
    categories: term.categories,
  }))
  const cogCategoryUniverse = await facilityCogCategoryUniverse(facilityId)
  const unionCategoryWhere = buildUnionCategoryWhereClause(
    termScopes,
    cogCategoryUniverse,
  )

  const cogRecords = await prisma.cOGRecord.findMany({
    where: {
      facilityId,
      vendorId: { in: contractVendorIds(contract) },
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
    },
  })

  const unionSpendSeries = buildMonthlySpendSeriesFromCogRows(
    cogRecords,
    unionCategoryWhere,
    contract.effectiveDate,
    end,
  )
  const unionSpendByMonth = new Map(
    unionSpendSeries.map((s) => [s.month, s.spend]),
  )

  const perTermResults = termsWithTiers.map((term, idx) => {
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
    return { termIndex: idx, series, rows, config: termConfigs[idx] }
  })

  applyEvaluationRebudget({ perTermResults, termsWithTiers, contract, end })

  const monthsTimeline =
    perTermResults[0]?.series.map((s) => s.month) ?? []

  const {
    volumeByMonth,
    inProgressVolumeByTermMonth,
    volumeDisplayByTermMonth,
  } = await buildVolumeSeriesState({
    contract,
    facilityId,
    end,
    isVolumeRebate,
    termsWithTiers,
    cogCategoryUniverse,
    overlayRebateRows,
  })

  return assembleTimelineRows({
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
  })
}
