"use server"

import { prisma } from "@/lib/db"
import { requireVendorDivisionScope } from "@/lib/divisions/caller-divisions"
import {
  contractsOwnedByVendor,
  contractsPrimaryOwnedByVendor,
} from "@/lib/actions/contracts-vendor-auth"
import { serialize } from "@/lib/serialize"
import { isRebateEarnedInWindow } from "@/lib/contracts/rebate-earned-filter"
import { topTierRatePct, vendorEffectiveRate } from "@/lib/vendor/contract-header-labels"
import { loadCarveOutMaxFractions } from "@/lib/vendor/carve-out-max-rate"
import {
  combineEarnedRateBases,
  earnedRebateRate,
  loadContractsMatchedDailySpend,
  loadContractsMatchedSpend,
  type DailySpend,
} from "@/lib/contracts/contract-matched-spend"
import {
  getPeriodRangeStart,
  isPeriodRange,
  type PeriodRange,
} from "@/lib/dates/period-range"
import { scaleRebateValueForEngine } from "@/lib/rebates/calculate"
import {
  marketShareTrend,
  type MarketShareSummary,
  type MarketShareTrend,
} from "@/lib/contracts/market-share-filter"
import { loadVendorMarketShare } from "@/lib/vendor/market-share"
import { priorEqualLengthWindow } from "@/lib/vendor/market-share-window"
import { z } from "zod"
import {
  loadConfirmedCategoryMapsForFacilities,
  normalizeCategoryKey,
} from "@/lib/categories/resolve"
import { canonicalizeCategoryName } from "@/lib/contracts/category-canonical"
import { hasSpendDollarTierLadder } from "@/lib/contracts/tier-metric"
import { getTrailing12MonthWindow } from "@/lib/dates/trailing-window"
import { effectiveStatusWhere, inForceContractWhere } from "@/lib/contracts/lifecycle-status"
import { isTierAchieved, performanceTierLabel } from "@/lib/vendor/performance-tiers"
import {
  computeVendorCompliance,
  computeContractCompliance,
} from "@/lib/contracts/vendor-compliance"

export interface MarketShareEntry {
  category: string
  vendorShare: number
  totalMarket: number
  sharePct: number
  priorSharePct: number | null
  trend: MarketShareTrend | null
}

export interface MarketShareFacilityEntry {
  facility: string
  vendorSpend: number
  marketSpend: number
  sharePct: number
}

export interface MarketShareData {
  byCategory: MarketShareEntry[]
  byFacility: MarketShareFacilityEntry[]
  overall: MarketShareSummary
  prior: { sharePct: number; from: string; to: string } | null
  window: { from: string | null; to: string }
  activeContracts: number
  revenueRank: number | null
}

export interface VendorPerformanceData {
  compliance: number | null
  delivery: number | null
  quality: number | null
  pricing: number | null
  responsiveness: number | null
  contractCount: number
  activeFacilities: number
  avgRebateRate: number
  totalSpend: number
}

export interface VendorPerformanceCategoryRow {
  category: string
  spend: number
  priorSpend: number
  pctOfPrior: number | null
}

export interface VendorPerformanceMonthlyTrendPoint {
  month: string
  spend: number
  rebates: number
}

export interface VendorPerformanceTier {
  contractId: string
  contractName: string
  facilityName: string | null
  tier: string
  threshold: number
  current: number
  rebateRate: number
  achieved: boolean
}

export interface VendorPerformanceContractRow {
  id: string
  name: string
  facility: string
  targetSpend: number
  actualSpend: number
  rebateRate: number | null
  rebateEarned: number
  rateBasisSpend: number
  rateBasisEarned: number
  compliance: number
  status: "on-track" | "exceeding" | "at-risk"
}

export interface ProductBenchmark {
  vendorItemNo: string
  description: string | null
  category: string | null
  nationalAvgPrice: number | null
  yourPrice: number | null
  percentile: number | null
}

const marketShareInputSchema = z.object({
  vendorId: z.string().optional(),
  facilityId: z.string().min(1).optional(),
  dateFrom: z.iso.datetime().optional(),
  dateTo: z.iso.datetime().optional(),
})

export async function getVendorMarketShare(input: {
  vendorId?: string
  facilityId?: string
  dateFrom?: string
  dateTo?: string
}): Promise<MarketShareData> {
  const { vendor, divisionIds } = await requireVendorDivisionScope()
  const vendorId = vendor.id
  const owned = contractsOwnedByVendor(vendorId, divisionIds)
  const { facilityId, dateFrom, dateTo } = marketShareInputSchema.parse(input)

  const now = new Date()
  const to = dateTo ? new Date(dateTo) : now
  const from = dateFrom ? new Date(dateFrom) : undefined
  const priorSpan = from ? priorEqualLengthWindow({ from, to }) : null

  const [current, prior, activeContracts] = await Promise.all([
    loadVendorMarketShare(vendorId, { from, to }, { facilityId }),
    priorSpan
      ? loadVendorMarketShare(vendorId, priorSpan, { facilityId })
      : Promise.resolve(null),
    prisma.contract.count({
      where: { AND: [owned, effectiveStatusWhere("active")] },
    }),
  ])

  const priorUsable = prior !== null && prior.summary.marketSpend > 0
  const priorByCategory = new Map(
    (prior?.result.rows ?? []).map((r) => [canonicalizeCategoryName(r.category), r.sharePct]),
  )
  const byCategory: MarketShareEntry[] = current.result.rows.map((r) => {
    const priorSharePct = priorUsable
      ? (priorByCategory.get(canonicalizeCategoryName(r.category)) ?? 0)
      : null
    return {
      category: r.category,
      vendorShare: r.vendorSpend,
      totalMarket: r.categoryTotal,
      sharePct: r.sharePct,
      priorSharePct,
      trend: marketShareTrend(r.sharePct, priorSharePct),
    }
  })

  const facilities = await prisma.facility.findMany({
    where: { id: { in: current.byFacility.map((f) => f.facilityId) } },
    select: { id: true, name: true },
  })
  const facilityName = new Map(facilities.map((f) => [f.id, f.name]))
  const byFacility: MarketShareFacilityEntry[] = current.byFacility.map((f) => ({
    facility: facilityName.get(f.facilityId) ?? "Unknown",
    vendorSpend: f.vendorSpend,
    marketSpend: f.marketSpend,
    sharePct: f.sharePct,
  }))

  const revenueRank = await vendorRevenueRank(
    vendorId,
    current.byFacility.map((f) => f.facilityId),
    { from, to },
  )

  return serialize({
    byCategory,
    byFacility,
    overall: current.summary,
    prior:
      prior && priorSpan && prior.summary.marketSpend > 0
        ? {
            sharePct: prior.summary.sharePct,
            from: priorSpan.from.toISOString(),
            to: priorSpan.to.toISOString(),
          }
        : null,
    window: { from: from ? from.toISOString() : null, to: to.toISOString() },
    activeContracts,
    revenueRank,
  })
}

async function vendorRevenueRank(
  vendorId: string,
  facilityIds: string[],
  span: { from?: Date; to: Date },
): Promise<number | null> {
  if (facilityIds.length === 0) return null
  const grouped = await prisma.cOGRecord.groupBy({
    by: ["vendorId"],
    where: {
      facilityId: { in: facilityIds },
      vendorId: { not: null },
      transactionDate: span.from ? { gte: span.from, lte: span.to } : { lte: span.to },
    },
    _sum: { extendedPrice: true },
  })
  const ranked = grouped
    .map((g) => ({ vendorId: g.vendorId, spend: Number(g._sum.extendedPrice ?? 0) }))
    .sort((a, b) => b.spend - a.spend)
  const idx = ranked.findIndex((r) => r.vendorId === vendorId)
  return idx >= 0 ? idx + 1 : null
}

export async function getVendorPerformance(_vendorId?: string): Promise<VendorPerformanceData> {
  const { vendor: sessionVendor, divisionIds } = await requireVendorDivisionScope()
  const vendorId = sessionVendor.id
  const owned = contractsOwnedByVendor(vendorId, divisionIds)
  const primary = contractsPrimaryOwnedByVendor(vendorId, divisionIds)

  const now = new Date()
  const { start: trailing12MoStart } = getTrailing12MonthWindow(now)

  const [contractCount, activeFacilities, cogAgg, rebateRows, contracts] =
    await Promise.all([
      prisma.contract.count({ where: { AND: [owned, effectiveStatusWhere("active", now)] } }),
      prisma.contract.groupBy({
        by: ["facilityId"],
        where: { AND: [owned, { facilityId: { not: null } }, inForceContractWhere(now)] },
      }),
      prisma.cOGRecord.aggregate({
        where: {
          vendorId,
          transactionDate: { gte: trailing12MoStart, lte: now },
        },
        _sum: { extendedPrice: true },
      }),
      prisma.contract.findMany({
        where: primary,
        select: {
          id: true,
          facilityId: true,
          contractFacilities: { select: { facilityId: true } },
          rebates: {
            where: { payPeriodEnd: { gte: trailing12MoStart, lte: now } },
            select: { payPeriodStart: true, payPeriodEnd: true, rebateEarned: true },
          },
          terms: {
            select: {
              termType: true,
              tiers: { select: { rebateType: true, rebateValue: true } },
            },
          },
        },
      }),
      prisma.contract.findMany({
        where: { AND: [primary, inForceContractWhere(now)] },
        select: { totalValue: true, annualValue: true },
      }),
    ])

  const totalSpend = Number(cogAgg._sum.extendedPrice ?? 0)
  const earningContracts = rebateRows.filter((c) =>
    c.rebates.some((r) => isRebateEarnedInWindow(r, trailing12MoStart, now)),
  )
  const earliestEarnedStart = earningContracts
    .flatMap((c) => c.rebates)
    .reduce<Date | null>(
      (min, r) => (r.payPeriodStart && (!min || r.payPeriodStart < min) ? r.payPeriodStart : min),
      null,
    )
  const [dailySpend, carveOutMax] = await Promise.all([
    earliestEarnedStart
      ? loadContractsMatchedDailySpend(earningContracts, {
          from: earliestEarnedStart,
          to: now,
        })
      : Promise.resolve(new Map<string, DailySpend[]>()),
    loadCarveOutMaxFractions(earningContracts.map((c) => c.id)),
  ])
  const avgRebateRate =
    combineEarnedRateBases(
      earningContracts
        .map((c) => ({
          c,
          basis: earnedRebateRate(c.rebates, dailySpend.get(c.id) ?? [], trailing12MoStart, now),
        }))
        .filter(
          ({ c, basis }) =>
            !vendorEffectiveRate(
              basis.rebateEarned,
              basis.periodSpend,
              topTierRatePct(c.terms, carveOutMax.get(c.id) ?? null),
            ).hidden,
        )
        .map(({ basis }) => basis),
    ).ratePct ?? 0

  const compliance = computeVendorCompliance({
    spend12Mo: totalSpend,
    annualTargets: contracts.map((c) =>
      Number(c.annualValue || c.totalValue || 0),
    ),
  })

  return serialize({
    compliance,
    delivery: null,
    quality: null,
    pricing: null,
    responsiveness: null,
    contractCount,
    activeFacilities: activeFacilities.length,
    avgRebateRate: Math.round(avgRebateRate * 100) / 100,
    totalSpend,
  })
}

export async function getVendorPerformanceCategoryBreakdown(
  _vendorId?: string,
): Promise<VendorPerformanceCategoryRow[]> {
  const { vendor: sessionVendor } = await requireVendorDivisionScope()
  const vendorId = sessionVendor.id

  const now = new Date()
  const { start: trailing12MoStart } = getTrailing12MonthWindow(now)
  const prior12MoStart = new Date(trailing12MoStart)
  prior12MoStart.setMonth(prior12MoStart.getMonth() - 12)

  const cogRows = await prisma.cOGRecord.findMany({
    where: {
      vendorId,
      transactionDate: { gte: prior12MoStart, lte: now },
    },
    select: { facilityId: true, category: true, extendedPrice: true, transactionDate: true },
  })
  const categoryMaps = await loadConfirmedCategoryMapsForFacilities(
    cogRows.map((r) => r.facilityId),
  )

  const buckets = new Map<
    string,
    { label: string; spend: number; priorSpend: number }
  >()
  for (const r of cogRows) {
    const raw = (r.category ?? "").trim() || "Uncategorized"
    const mapped = categoryMaps.forFacility(r.facilityId).get(normalizeCategoryKey(raw)) ?? raw
    const key = canonicalizeCategoryName(mapped) || "uncategorized"
    const bucket = buckets.get(key) ?? { label: mapped, spend: 0, priorSpend: 0 }
    const amount = Number(r.extendedPrice ?? 0)
    if (r.transactionDate && r.transactionDate >= trailing12MoStart) {
      bucket.spend += amount
    } else {
      bucket.priorSpend += amount
    }
    buckets.set(key, bucket)
  }

  const rows = Array.from(buckets.values())
    .map((b) => ({
      category: b.label,
      spend: b.spend,
      priorSpend: b.priorSpend,
      pctOfPrior:
        b.priorSpend > 0
          ? Math.round((b.spend / b.priorSpend) * 1000) / 10
          : null,
    }))
    .filter((r) => r.spend > 0 || r.priorSpend > 0)
    .sort((a, b) => b.spend - a.spend)

  return serialize(rows)
}

export async function getVendorPerformanceMonthlyTrend(
  _vendorId?: string,
): Promise<VendorPerformanceMonthlyTrendPoint[]> {
  const { vendor: sessionVendor, divisionIds } = await requireVendorDivisionScope()
  const vendorId = sessionVendor.id
  const owned = contractsPrimaryOwnedByVendor(vendorId, divisionIds)

  const now = new Date()
  const { start: from } = getTrailing12MonthWindow(now)

  const [cogRows, rebateRows] = await Promise.all([
    prisma.cOGRecord.findMany({
      where: { vendorId, transactionDate: { gte: from, lte: now } },
      select: { transactionDate: true, extendedPrice: true },
    }),
    prisma.rebate.findMany({
      where: {
        contract: owned,
        payPeriodEnd: { gte: from, lte: now },
      },
      select: { payPeriodEnd: true, rebateEarned: true },
    }),
  ])

  const monthMap = new Map<string, { spend: number; rebates: number }>()

  for (const r of cogRows) {
    const key = r.transactionDate.toISOString().slice(0, 7)
    const entry = monthMap.get(key) ?? { spend: 0, rebates: 0 }
    entry.spend += Number(r.extendedPrice ?? 0)
    monthMap.set(key, entry)
  }

  for (const r of rebateRows) {
    if (!r.payPeriodEnd) continue
    const key = r.payPeriodEnd.toISOString().slice(0, 7)
    const entry = monthMap.get(key) ?? { spend: 0, rebates: 0 }
    entry.rebates += Number(r.rebateEarned ?? 0)
    monthMap.set(key, entry)
  }

  return serialize(
    Array.from(monthMap.entries())
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([month, data]) => ({ month, ...data })),
  )
}

export async function getVendorPerformanceTiers(
  _vendorId?: string,
): Promise<VendorPerformanceTier[]> {
  const { vendor: sessionVendor, divisionIds } = await requireVendorDivisionScope()
  const vendorId = sessionVendor.id
  const owned = contractsPrimaryOwnedByVendor(vendorId, divisionIds)

  const now = new Date()
  const { start: trailing12MoStart } = getTrailing12MonthWindow(now)

  const contracts = await prisma.contract.findMany({
    where: { AND: [owned, inForceContractWhere(now)] },
    select: {
      id: true,
      name: true,
      facilityId: true,
      contractFacilities: { select: { facilityId: true } },
      facility: { select: { name: true } },
      terms: {
        select: {
          termName: true,
          termType: true,
          tiers: {
            orderBy: { tierNumber: "asc" },
            select: {
              tierNumber: true,
              tierName: true,
              spendMin: true,
              rebateValue: true,
              rebateType: true,
            },
          },
        },
      },
    },
  })

  const spendMap = await loadContractsMatchedSpend(contracts, {
    from: trailing12MoStart,
    to: now,
  })

  const out: VendorPerformanceTier[] = []
  for (const c of contracts) {
    const current = spendMap.get(c.id) ?? 0
    const ladderTerms = c.terms.filter((term) => hasSpendDollarTierLadder(term))
    for (const term of ladderTerms) {
      for (const t of term.tiers) {
        const threshold = Number(t.spendMin ?? 0)
        out.push({
          contractId: c.id,
          contractName: c.name,
          facilityName: c.facility?.name ?? null,
          tier: performanceTierLabel(t, term.termName, ladderTerms.length),
          threshold,
          current,
          rebateRate: scaleRebateValueForEngine(t.rebateValue ?? 0, t.rebateType),
          achieved: isTierAchieved(threshold, current),
        })
      }
    }
  }

  return serialize(out)
}

export async function getVendorPerformanceContracts(
  _vendorId?: string,
  range: PeriodRange = "ytd",
): Promise<VendorPerformanceContractRow[]> {
  const { vendor: sessionVendor, divisionIds } = await requireVendorDivisionScope()
  const vendorId = sessionVendor.id
  const owned = contractsPrimaryOwnedByVendor(vendorId, divisionIds)
  const scope: PeriodRange = isPeriodRange(range) ? range : "ytd"

  const now = new Date()
  const { start: trailing12MoStart } = getTrailing12MonthWindow(now)
  const rangeStart = getPeriodRangeStart(scope, now)

  const contracts = await prisma.contract.findMany({
    where: { AND: [owned, inForceContractWhere(now)] },
    select: {
      id: true,
      name: true,
      totalValue: true,
      annualValue: true,
      facilityId: true,
      contractFacilities: { select: { facilityId: true } },
      facility: { select: { name: true } },
      rebates: {
        select: {
          payPeriodStart: true,
          payPeriodEnd: true,
          rebateEarned: true,
        },
      },
      terms: {
            select: {
              termType: true,
              tiers: { select: { rebateType: true, rebateValue: true } },
            },
          },
    },
  })
  if (contracts.length === 0) return []

  const earliestEarnedStart = contracts
    .flatMap((c) => c.rebates)
    .filter((r) => isRebateEarnedInWindow(r, rangeStart, now))
    .reduce<Date | null>(
      (min, r) => (r.payPeriodStart && (!min || r.payPeriodStart < min) ? r.payPeriodStart : min),
      null,
    )

  const [spend12MoMap, spendRangeMap, dailySpend, carveOutMax] = await Promise.all([
    loadContractsMatchedSpend(contracts, { from: trailing12MoStart, to: now }),
    loadContractsMatchedSpend(contracts, { from: rangeStart, to: now }),
    earliestEarnedStart
      ? loadContractsMatchedDailySpend(contracts, { from: earliestEarnedStart, to: now })
      : Promise.resolve(new Map<string, DailySpend[]>()),
    loadCarveOutMaxFractions(contracts.map((c) => c.id)),
  ])

  const rows: VendorPerformanceContractRow[] = contracts.map((c) => {
    const actualSpend = spendRangeMap.get(c.id) ?? 0
    const targetSpend = Number(c.annualValue || c.totalValue || 0)
    const compliance =
      computeContractCompliance({
        spend12Mo: spend12MoMap.get(c.id) ?? 0,
        annualTarget: targetSpend,
      }) ?? 0
    const status: "on-track" | "exceeding" | "at-risk" =
      compliance >= 100 ? "exceeding" : compliance >= 90 ? "on-track" : "at-risk"
    const basis = earnedRebateRate(c.rebates, dailySpend.get(c.id) ?? [], rangeStart, now)
    const shown = vendorEffectiveRate(
      basis.rebateEarned,
      basis.periodSpend,
      topTierRatePct(c.terms, carveOutMax.get(c.id) ?? null),
    )
    return {
      id: c.id,
      name: c.name,
      facility: c.facility?.name ?? "—",
      targetSpend,
      actualSpend,
      rebateRate: shown.ratePct === null ? null : Math.round(shown.ratePct * 100) / 100,
      rebateEarned: basis.rebateEarned,
      rateBasisSpend: shown.ratePct === null ? 0 : basis.periodSpend,
      rateBasisEarned: shown.ratePct === null ? 0 : basis.rebateEarned,
      compliance,
      status,
    }
  })

  return serialize(rows)
}

export async function getProductBenchmarks(input: {
  vendorId?: string
  category?: string
}): Promise<ProductBenchmark[]> {
  const { vendor } = await requireVendorDivisionScope()
  const vendorId = vendor.id
  const { category } = input

  const where: Record<string, unknown> = { vendorId }
  if (category) where.category = category

  const benchmarks = await prisma.productBenchmark.findMany({
    where,
    orderBy: { vendorItemNo: "asc" },
    take: 50,
  })

  return serialize(benchmarks.map((b) => ({
    vendorItemNo: b.vendorItemNo,
    description: b.description,
    category: b.category,
    nationalAvgPrice: b.nationalAvgPrice ? Number(b.nationalAvgPrice) : null,
    yourPrice: b.percentile50 ? Number(b.percentile50) : null,
    percentile: null,
  })))
}
