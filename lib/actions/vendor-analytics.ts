"use server"

import { prisma } from "@/lib/db"
import { requireVendorDivisionScope } from "@/lib/divisions/caller-divisions"
import { contractsOwnedByVendor } from "@/lib/actions/contracts-vendor-auth"
import { loadContractCategoryMap } from "@/lib/categories/contract-category-map"
import { serialize } from "@/lib/serialize"
import {
  sumEarnedRebatesInWindow,
  sumEarnedRebatesLifetime,
} from "@/lib/contracts/rebate-earned-filter"
import {
  getPeriodRangeStart,
  isPeriodRange,
  type PeriodRange,
} from "@/lib/dates/period-range"
import { scaleRebateValueForEngine } from "@/lib/rebates/calculate"
import { computeCategoryMarketShare } from "@/lib/contracts/market-share-filter"
import {
  loadConfirmedCategoryMap,
  normalizeCategoryKey,
} from "@/lib/categories/resolve"
import { canonicalizeCategoryName } from "@/lib/contracts/category-canonical"
import { hasSpendDollarTierLadder } from "@/lib/contracts/tier-metric"
import { getTrailing12MonthWindow } from "@/lib/dates/trailing-window"
import { effectiveStatusWhere, inForceContractWhere } from "@/lib/contracts/lifecycle-status"
import { isTierAchieved } from "@/lib/vendor/performance-tiers"
import {
  computeVendorCompliance,
  computeContractCompliance,
} from "@/lib/contracts/vendor-compliance"

// ─── Types ───────────────────────────────────────────────────────

export interface MarketShareEntry {
  category: string
  vendorShare: number
  totalMarket: number
}

export interface MarketShareData {
  byCategory: MarketShareEntry[]
  byFacility: { facility: string; share: number }[]
  trend: { month: string; share: number }[]
  /** Vendor's real active contract count (2026-06-09 audit — the client
   * previously displayed byFacility.length labeled "active contracts"). */
  activeContracts: number
  /** Vendor's 1-based rank by total spend among all vendors at the
   * facilities in scope (previously hardcoded to 1 in the client). */
  revenueRank: number | null
}

export interface VendorPerformanceData {
  /** Real signal: trailing 12-month spend vs annualValue target. */
  compliance: number | null
  /** No on-time-delivery data source today; null until we ingest one. */
  delivery: number | null
  /** No quality scoring model today; null until we ingest one. */
  quality: number | null
  /** No price-variance benchmarking pipeline today; null until we ingest one. */
  pricing: number | null
  /** No vendor responsiveness signal today; null until we ingest one. */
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
  rebateRate: number
  rebateEarned: number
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

// ─── Market Share ───────────────────────────────────────────────

export async function getVendorMarketShare(input: {
  vendorId?: string
  facilityId?: string
  dateFrom?: string
  dateTo?: string
}): Promise<MarketShareData> {
  const { vendor, divisionIds } = await requireVendorDivisionScope()
  const vendorId = vendor.id
  const owned = contractsOwnedByVendor(vendorId, divisionIds)
  const { facilityId, dateFrom, dateTo } = input

  // 2026-06-09 vendor audit: this previously raw-groupBy'd `category`
  // with no confirmed CategoryMapping remap, no contract-category fallback
  // and no canonical bucketing — so the /vendor/market-share page showed
  // DIFFERENT category names (raw "Joints-Ortho") than the vendor
  // dashboard widget ("Ortho-Joints") for the same dollars, and a new
  // raw-variant import would have split buckets. Route through the
  // canonical computeCategoryMarketShare like every other share surface
  // (AGENTS.md invariants table). Scope: vendor's facilities (or the
  // requested one), window bounded at NOW so future-dated COG rows don't
  // inflate the totals.
  // 2026-06-09 audit: the requested facilityId must be one the vendor
  // actually does business with — pre-fix a vendor could pass ANY
  // facility's id and read its full per-category spend totals (the share
  // denominators). Intersecting with the vendor's own COG facilities
  // closes that while keeping the filter feature.
  const vendorFacilityIds = (
    await prisma.cOGRecord.findMany({
      where: { vendorId },
      select: { facilityId: true },
      distinct: ["facilityId"],
    })
  ).map((r) => r.facilityId)
  const scopeFacilityIds = facilityId
    ? vendorFacilityIds.filter((id) => id === facilityId)
    : vendorFacilityIds

  const dateWindow =
    dateFrom && dateTo
      ? { transactionDate: { gte: new Date(dateFrom), lte: new Date(dateTo) } }
      : { transactionDate: { lte: new Date() } }

  const cogRows =
    scopeFacilityIds.length > 0
      ? await prisma.cOGRecord.findMany({
          where: { facilityId: { in: scopeFacilityIds }, ...dateWindow },
          select: {
            vendorId: true,
            category: true,
            extendedPrice: true,
            contractId: true,
          },
        })
      : []

  const shareContractIds = Array.from(
    new Set(cogRows.map((r) => r.contractId).filter((v): v is string => !!v)),
  )
  const shareContractCategoryMap = await loadContractCategoryMap(shareContractIds)
  const confirmedCategoryMap = await loadConfirmedCategoryMap()

  const computed = computeCategoryMarketShare({
    rows: cogRows,
    contractCategoryMap: shareContractCategoryMap,
    vendorId,
    confirmedCategoryMap,
  })

  const byCategory = computed.rows.map((r) => ({
    category: r.category,
    vendorShare: r.vendorSpend,
    totalMarket: r.categoryTotal,
  }))

  // Real stats for the client header (2026-06-09 audit): actual active
  // contract count, and the vendor's rank by total spend among all vendors
  // at the in-scope facilities — computed from rows already in memory.
  const activeContracts = await prisma.contract.count({
    where: { AND: [owned, effectiveStatusWhere("active")] },
  })
  const spendByVendor = new Map<string, number>()
  for (const r of cogRows) {
    if (!r.vendorId) continue
    spendByVendor.set(
      r.vendorId,
      (spendByVendor.get(r.vendorId) ?? 0) + Number(r.extendedPrice ?? 0),
    )
  }
  const ranked = Array.from(spendByVendor.entries()).sort((a, b) => b[1] - a[1])
  const rankIdx = ranked.findIndex(([vid]) => vid === vendorId)
  const revenueRank = rankIdx >= 0 ? rankIdx + 1 : null

  // By facility — `share` is the vendor's PERCENTAGE of each facility's
  // total spend, not the raw dollars. Pre-fix the chart's `${v}%` axis
  // formatter rendered values like "2,153,450%" because raw dollars
  // were piped into a percentage axis.
  const vendorFacilityRecords = await prisma.cOGRecord.groupBy({
    by: ["facilityId"],
    where: { vendorId },
    _sum: { extendedPrice: true },
  })

  const facilityIds = vendorFacilityRecords.map((r) => r.facilityId)
  const facilities = await prisma.facility.findMany({
    where: { id: { in: facilityIds } },
    select: { id: true, name: true },
  })
  const facilityMap = new Map(facilities.map((f) => [f.id, f.name]))

  // Total spend per facility (across ALL vendors) — denominator for
  // share %.
  const totalFacilityRecords =
    facilityIds.length > 0
      ? await prisma.cOGRecord.groupBy({
          by: ["facilityId"],
          where: { facilityId: { in: facilityIds } },
          _sum: { extendedPrice: true },
        })
      : []
  const facilityTotalMap = new Map(
    totalFacilityRecords.map((r) => [
      r.facilityId,
      Number(r._sum.extendedPrice ?? 0),
    ]),
  )

  const byFacility = vendorFacilityRecords.map((r) => {
    const vendorAt = Number(r._sum.extendedPrice ?? 0)
    const total = facilityTotalMap.get(r.facilityId) ?? 0
    const share = total > 0 ? (vendorAt / total) * 100 : 0
    return {
      facility: facilityMap.get(r.facilityId) ?? "Unknown",
      share: Number(share.toFixed(1)),
    }
  })

  return serialize({ byCategory, byFacility, trend: [], activeContracts, revenueRank })
}

// ─── Performance KPIs ───────────────────────────────────────────

export async function getVendorPerformance(_vendorId?: string): Promise<VendorPerformanceData> {
  const { vendor: sessionVendor, divisionIds } = await requireVendorDivisionScope()
  const vendorId = sessionVendor.id
  const owned = contractsOwnedByVendor(vendorId, divisionIds)

  // Charles vendor /performance audit (V2): the prior implementation
  // returned hard-coded `delivery: 95, quality: 90, pricing: 85` whenever
  // a vendor had any active contracts — Charles called these out as
  // misleading. We don't have an on-time-delivery feed, a QA scoring
  // model, or a price-variance pipeline yet, so those axes are returned
  // as `null` and the radar UI renders an explicit "not yet enabled"
  // placeholder. Spend Compliance is the one axis with a real signal:
  // trailing 12-month vendor COG vs the sum of active-contract
  // annualValue / totalValue targets. That mirrors the canonical spend
  // source per AGENTS.md (cOGRecord, not the sparse ContractPeriod
  // rollup — see `getVendorSpendTrend` rationale).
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
      prisma.rebate.findMany({
        where: { contract: owned },
        select: {
          payPeriodEnd: true,
          rebateEarned: true,
        },
      }),
      prisma.contract.findMany({
        where: { AND: [owned, inForceContractWhere(now)] },
        select: { totalValue: true, annualValue: true },
      }),
    ])

  const totalSpend = Number(cogAgg._sum.extendedPrice ?? 0)
  // 2026-06-09 audit: this divided LIFETIME rebate by TRAILING-12MO spend
  // (mixed windows → 18.43% on prod where 12mo/12mo is 17.03%). Window the
  // numerator to the same trailing 12 months as the spend denominator,
  // keeping the canonical earned rule (payPeriodEnd <= today) via the helper.
  const totalRebate = sumEarnedRebatesLifetime(
    rebateRows.filter(
      (r) => r.payPeriodEnd && r.payPeriodEnd >= trailing12MoStart,
    ),
    now,
  )
  const avgRebateRate = totalSpend > 0 ? (totalRebate / totalSpend) * 100 : 0

  // 2026-06-09 audit (compliance unification): three vendor surfaces
  // computed three different compliance values. This is now the ONE
  // canonical definition — trailing-12mo vendor COG spend ÷ Σ
  // active-contract annual targets, capped at VENDOR_COMPLIANCE_CAP_PCT
  // — owned by lib/contracts/vendor-compliance.ts (AGENTS.md
  // invariants table). Note: previously capped at 100 here; the
  // canonical cap is 120, so over-target vendors now read >100%.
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

// ─── Vendor Performance: Category Breakdown ─────────────────────

/**
 * Trailing 12-month vendor-scoped spend by category, with the prior
 * 12-month window as the comparison "target". Replaces the old
 * `MOCK_CATEGORY_BREAKDOWN` constants on the vendor /performance page
 * (Charles V2 audit). Sourced from cOGRecord per AGENTS.md — same data
 * source as `getVendorSpendTrend` and the vendor dashboard market-share
 * card.
 */
export async function getVendorPerformanceCategoryBreakdown(
  _vendorId?: string,
): Promise<VendorPerformanceCategoryRow[]> {
  const { vendor: sessionVendor } = await requireVendorDivisionScope()
  const vendorId = sessionVendor.id

  const now = new Date()
  const { start: trailing12MoStart } = getTrailing12MonthWindow(now)
  const prior12MoStart = new Date(trailing12MoStart)
  prior12MoStart.setMonth(prior12MoStart.getMonth() - 12)

  // 2026-06-09 audit: the raw `groupBy(category)` split buckets across
  // name variants ("Joints-Ortho" vs "Ortho-Joints") — the exact class
  // the canonical-category invariant exists for, and the same fix the
  // /vendor/market-share page already got. Apply the confirmed
  // CategoryMapping remap first, then bucket by canonicalizeCategoryName,
  // keeping the first-seen display label.
  const [cogRows, confirmedMap] = await Promise.all([
    prisma.cOGRecord.findMany({
      where: {
        vendorId,
        transactionDate: { gte: prior12MoStart, lte: now },
      },
      select: { category: true, extendedPrice: true, transactionDate: true },
    }),
    loadConfirmedCategoryMap(),
  ])

  const buckets = new Map<
    string,
    { label: string; spend: number; priorSpend: number }
  >()
  for (const r of cogRows) {
    const raw = (r.category ?? "").trim() || "Uncategorized"
    const mapped = confirmedMap.get(normalizeCategoryKey(raw)) ?? raw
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

// ─── Vendor Performance: Monthly Trend ──────────────────────────

/**
 * Last 12 months of vendor-scoped COG spend bucketed by transaction
 * month, plus rebates earned (`payPeriodEnd` within the same window).
 * Replaces `MOCK_MONTHLY_TREND` on the vendor /performance Overview
 * tab. Same canonical source as `getVendorSpendTrend` in
 * `vendor-dashboard.ts` (kept here as a peer rather than re-importing
 * a `"use server"` action that lives in another off-limits file).
 */
export async function getVendorPerformanceMonthlyTrend(
  _vendorId?: string,
): Promise<VendorPerformanceMonthlyTrendPoint[]> {
  const { vendor: sessionVendor, divisionIds } = await requireVendorDivisionScope()
  const vendorId = sessionVendor.id
  const owned = contractsOwnedByVendor(vendorId, divisionIds)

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

// ─── Vendor Performance: Real Rebate Tiers ──────────────────────

/**
 * Real `ContractTier` rows for the vendor's active contracts, joined
 * with trailing-12mo vendor-scoped COG so each tier carries a `current`
 * progress value. Replaces `MOCK_DEFAULT_REBATE_TIERS` (Charles V2
 * audit). Per AGENTS.md, `ContractTier.rebateValue` is stored as a
 * fraction (0.05 = 5%), so we scale by 100 at the Prisma boundary.
 */
export async function getVendorPerformanceTiers(
  _vendorId?: string,
): Promise<VendorPerformanceTier[]> {
  const { vendor: sessionVendor, divisionIds } = await requireVendorDivisionScope()
  const vendorId = sessionVendor.id
  const owned = contractsOwnedByVendor(vendorId, divisionIds)

  const now = new Date()
  const { start: trailing12MoStart } = getTrailing12MonthWindow(now)

  const contracts = await prisma.contract.findMany({
    where: { AND: [owned, inForceContractWhere(now)] },
    select: {
      id: true,
      name: true,
      facility: { select: { name: true } },
      terms: {
        select: {
          // termType needed by the hasSpendDollarTierLadder gate below.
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

  const contractIds = contracts.map((c) => c.id)
  const cogByContract =
    contractIds.length > 0
      ? await prisma.cOGRecord.groupBy({
          by: ["contractId"],
          where: {
            vendorId,
            contractId: { in: contractIds },
            transactionDate: { gte: trailing12MoStart, lte: now },
          },
          _sum: { extendedPrice: true },
        })
      : []
  const spendMap = new Map(
    cogByContract.map((r) => [
      r.contractId ?? "",
      Number(r._sum.extendedPrice ?? 0),
    ]),
  )

  const out: VendorPerformanceTier[] = []
  for (const c of contracts) {
    const current = spendMap.get(c.id) ?? 0
    for (const term of c.terms) {
      // 2026-06-09 audit: only spend-DOLLAR ladders belong here —
      // market_share/compliance tiers store a PERCENT (0-100) in
      // spendMin, so comparing dollar spend against them marked every
      // percent tier trivially "achieved"; carve_out/tie_in placeholder
      // tiers (rebateValue 0) are display noise. Same gate as the
      // contract-detail Tier Achievement panel (AGENTS.md invariants).
      if (!hasSpendDollarTierLadder(term)) continue
      for (const t of term.tiers) {
        const threshold = Number(t.spendMin ?? 0)
        out.push({
          contractId: c.id,
          contractName: c.name,
          facilityName: c.facility?.name ?? null,
          tier: t.tierName ?? `Tier ${t.tierNumber}`,
          threshold,
          current,
          // Stored as fraction (0.05 = 5%) — route through the canonical
          // boundary helper per AGENTS.md "Rebate engine units" rule
          // (Charles 2026-05-04 DRIFT-3).
          rebateRate: scaleRebateValueForEngine(t.rebateValue ?? 0, t.rebateType),
          achieved: isTierAchieved(threshold, current),
        })
      }
    }
  }

  return serialize(out)
}

// ─── Vendor Performance: Per-Contract Rows ──────────────────────

export async function getVendorPerformanceContracts(
  _vendorId?: string,
  range: PeriodRange = "ytd",
): Promise<VendorPerformanceContractRow[]> {
  const { vendor: sessionVendor, divisionIds } = await requireVendorDivisionScope()
  const vendorId = sessionVendor.id
  const owned = contractsOwnedByVendor(vendorId, divisionIds)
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
      facility: { select: { name: true } },
    },
  })
  if (contracts.length === 0) return []

  const contractIds = contracts.map((c) => c.id)

  const [cog12MoByContract, cogRangeByContract, rebateRows] =
    await Promise.all([
      prisma.cOGRecord.groupBy({
        by: ["contractId"],
        where: {
          vendorId,
          contractId: { in: contractIds },
          transactionDate: { gte: trailing12MoStart, lte: now },
        },
        _sum: { extendedPrice: true },
      }),
      prisma.cOGRecord.groupBy({
        by: ["contractId"],
        where: {
          vendorId,
          contractId: { in: contractIds },
          transactionDate: rangeStart
            ? { gte: rangeStart, lte: now }
            : { lte: now },
        },
        _sum: { extendedPrice: true },
      }),
      prisma.rebate.findMany({
        where: { contractId: { in: contractIds } },
        select: {
          contractId: true,
          payPeriodEnd: true,
          rebateEarned: true,
        },
      }),
    ])

  const spend12MoMap = new Map(
    cog12MoByContract.map((r) => [
      r.contractId ?? "",
      Number(r._sum.extendedPrice ?? 0),
    ]),
  )
  const spendRangeMap = new Map(
    cogRangeByContract.map((r) => [
      r.contractId ?? "",
      Number(r._sum.extendedPrice ?? 0),
    ]),
  )

  const rebatesByContract = new Map<
    string,
    { payPeriodEnd: Date | null; rebateEarned: number }[]
  >()
  for (const r of rebateRows) {
    if (!r.contractId) continue
    const list = rebatesByContract.get(r.contractId) ?? []
    list.push({
      payPeriodEnd: r.payPeriodEnd,
      rebateEarned: Number(r.rebateEarned ?? 0),
    })
    rebatesByContract.set(r.contractId, list)
  }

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
    const rebateEarned = sumEarnedRebatesInWindow(
      rebatesByContract.get(c.id) ?? [],
      rangeStart,
      now,
    )
    const rebateRate = actualSpend > 0 ? (rebateEarned / actualSpend) * 100 : 0
    return {
      id: c.id,
      name: c.name,
      facility: c.facility?.name ?? "—",
      targetSpend,
      actualSpend,
      rebateRate: Math.round(rebateRate * 100) / 100,
      rebateEarned,
      compliance,
      status,
    }
  })

  return serialize(rows)
}

// ─── Product Benchmarks ─────────────────────────────────────────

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
