"use server"

import { requireVendor } from "@/lib/actions/auth"
import { prisma } from "@/lib/db"
import { serialize } from "@/lib/serialize"
import { canonicalizeCategoryName } from "@/lib/contracts/category-canonical"
import { getTrailing12MonthWindow } from "@/lib/dates/trailing-window"
import { contractsPrimaryOwnedByVendor } from "@/lib/actions/contracts-vendor-auth"
import { callerVendorDivisionIds } from "@/lib/divisions/caller-divisions"
import {
  divisionCategoryKeySet,
  categoryInDivisionScope,
} from "@/lib/divisions/category-scope"
import { clamp01 } from "@/lib/math/clamp"
import { inForceContractWhere } from "@/lib/contracts/lifecycle-status"

export interface VendorOpportunityData {
  currentAsp: number
  currentRevenue: number
  addressableSpend: number
  currentShare: number
  competitiveThreat: string | null
  topCompetitorSharePct: number | null
  rebateCostPct: number
  contractTypeCount: number
  hasCapitalContract: boolean
  categoryBenchmarks: VendorCategoryBenchmark[]
  hasData: boolean
}

export interface VendorCategoryBenchmark {
  category: string
  currentAsp: number
  benchmarkAvg: number | null
}

export async function getVendorOpportunityData(
  facilityId?: string,
): Promise<VendorOpportunityData> {
  const { vendor, user } = await requireVendor()
  const scopedFacilityId = facilityId?.trim() || undefined
  const divisionIds = await callerVendorDivisionIds(user.id, vendor.id)
  const divisionCategoryKeys = await divisionCategoryKeySet(divisionIds)

  const { start: windowStart, end: windowEnd } = getTrailing12MonthWindow()

  const [vendorRows, vendorContracts, vendorRebates] = await Promise.all([
    prisma.cOGRecord.findMany({
      where: {
        vendorId: vendor.id,
        transactionDate: { gte: windowStart, lte: windowEnd },
        ...(scopedFacilityId ? { facilityId: scopedFacilityId } : {}),
      },
      select: {
        extendedPrice: true,
        quantity: true,
        category: true,
        facilityId: true,
      },
    }),
    prisma.contract.findMany({
      where: {
        ...contractsPrimaryOwnedByVendor(vendor.id, divisionIds),
        ...inForceContractWhere(),
      },
      select: { contractType: true },
    }),
    prisma.rebate.findMany({
      where: {
        contract: contractsPrimaryOwnedByVendor(vendor.id, divisionIds),
        payPeriodEnd: { gte: windowStart, lte: windowEnd },
      },
      select: { rebateEarned: true },
    }),
  ])

  let currentRevenue = 0
  let vendorQty = 0
  const canonicalCats = new Set<string>()
  const facilityIds = new Set<string>()
  const catAgg = new Map<string, { label: string; spend: number; qty: number }>()
  const scopedVendorRows = vendorRows.filter((r) =>
    categoryInDivisionScope(r.category, divisionCategoryKeys),
  )
  for (const r of scopedVendorRows) {
    const spend = Number(r.extendedPrice ?? 0)
    currentRevenue += spend
    vendorQty += r.quantity ?? 0
    if (r.category) {
      const key = canonicalizeCategoryName(r.category)
      canonicalCats.add(key)
      const cur = catAgg.get(key) ?? { label: r.category, spend: 0, qty: 0 }
      cur.spend += spend
      cur.qty += r.quantity ?? 0
      catAgg.set(key, cur)
    }
    facilityIds.add(r.facilityId)
  }

  const uploadedBenchmarks = await prisma.productBenchmark.findMany({
    where: { vendorId: vendor.id },
    select: { category: true, nationalAvgPrice: true },
  })
  const benchAgg = new Map<string, { sum: number; n: number }>()
  for (const b of uploadedBenchmarks) {
    if (!b.category || b.nationalAvgPrice == null) continue
    const key = canonicalizeCategoryName(b.category)
    const cur = benchAgg.get(key) ?? { sum: 0, n: 0 }
    cur.sum += Number(b.nationalAvgPrice)
    cur.n += 1
    benchAgg.set(key, cur)
  }
  const categoryBenchmarks: VendorCategoryBenchmark[] = [...catAgg.entries()]
    .map(([key, agg]) => {
      const bench = benchAgg.get(key)
      return {
        category: agg.label,
        currentAsp: agg.qty > 0 ? agg.spend / agg.qty : 0,
        benchmarkAvg: bench && bench.n > 0 ? bench.sum / bench.n : null,
      }
    })
    .sort((a, b) => b.currentAsp - a.currentAsp)

  let addressableSpend = 0
  const competitorSpend = new Map<string, { name: string; spend: number }>()
  if (canonicalCats.size > 0 && facilityIds.size > 0) {
    const twoWayConnections = await prisma.connection.findMany({
      where: {
        vendorId: vendor.id,
        status: "accepted",
        mode: "two_way",
        facilityId: { in: [...facilityIds] },
      },
      select: { facilityId: true },
    })
    const twoWayFacilityIds = twoWayConnections.map((c) => c.facilityId)
    if (twoWayFacilityIds.length > 0) {
      const marketRows = await prisma.cOGRecord.findMany({
        where: {
          facilityId: { in: twoWayFacilityIds },
          transactionDate: { gte: windowStart, lte: windowEnd },
          category: { not: null },
        },
        select: {
          extendedPrice: true,
          category: true,
          vendorId: true,
          vendor: { select: { name: true, displayName: true } },
        },
      })
      for (const r of marketRows) {
        if (
          !r.category ||
          !canonicalCats.has(canonicalizeCategoryName(r.category))
        )
          continue
        const spend = Number(r.extendedPrice ?? 0)
        addressableSpend += spend
        if (r.vendorId && r.vendorId !== vendor.id) {
          const name =
            r.vendor?.displayName ?? r.vendor?.name ?? "Unknown vendor"
          const cur = competitorSpend.get(r.vendorId) ?? { name, spend: 0 }
          cur.spend += spend
          competitorSpend.set(r.vendorId, cur)
        }
      }
    }
  }

  const topCompetitor = [...competitorSpend.values()].sort(
    (a, b) => b.spend - a.spend,
  )[0]

  const currentAsp = vendorQty > 0 ? currentRevenue / vendorQty : 0
  const currentShare =
    addressableSpend > 0 ? Math.min(1, currentRevenue / addressableSpend) : 0

  const competitiveThreat = topCompetitor?.name ?? null
  const topCompetitorSharePct =
    addressableSpend > 0 && topCompetitor
      ? clamp01(topCompetitor.spend / addressableSpend)
      : null
  const sumEarnedRebates = vendorRebates.reduce(
    (s, r) => s + Number(r.rebateEarned ?? 0),
    0,
  )
  const rebateCostPct =
    currentRevenue > 0 ? clamp01(sumEarnedRebates / currentRevenue) : 0
  const distinctTypes = new Set(vendorContracts.map((c) => c.contractType))
  const contractTypeCount = distinctTypes.size
  const hasCapitalContract =
    distinctTypes.has("capital") || distinctTypes.has("tie_in")

  return serialize({
    currentAsp,
    currentRevenue,
    addressableSpend,
    currentShare,
    competitiveThreat,
    topCompetitorSharePct,
    rebateCostPct,
    contractTypeCount,
    hasCapitalContract,
    categoryBenchmarks,
    hasData: scopedVendorRows.length > 0,
  })
}
