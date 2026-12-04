"use server"

import { requireFacility } from "@/lib/actions/auth"
import { getTrailing12MonthWindow } from "@/lib/dates/trailing-window"
import { prisma } from "@/lib/db"
import { serialize } from "@/lib/serialize"
import { toSafeResult, type SafeResult } from "@/lib/actions/safe-result"
import {
  canonicalizeCategoryName,
  UNCATEGORIZED_CATEGORY,
} from "@/lib/contracts/category-canonical"
import {
  pricedCaseFields,
  resolveCaseReimbursement,
} from "@/lib/case-costing/cpt-rate-map"
import {
  pricedCaseMargin,
  reimbursementBasisSplit,
} from "@/lib/case-costing/priced-margin"
import { loadPayorRateSchedule } from "@/lib/case-costing/payor-rate-schedule"
import { IMPLIED_SUPPLY_COST_PCT } from "@/lib/financial-analysis/prospective-impact-model"

export interface AnalysisCategoryRow {
  category: string
  spendShare: number
  asp: number
  volumeShare: number
}

export interface AnalysisVendorRow {
  vendor: string
  spendShare: number
}

export interface AnalysisDataScope {
  start?: string
  end?: string
  categories?: string[]
}


export interface FacilityAnalysisData {
  currentVendorSpend: number
  windowStart: string
  windowEnd: string
  windowMonths: number
  avgMonthlySpend: number
  annualizedVendorSpend: number
  availableCategories: string[]
  netRevenue: number
  revenueIsImplied: boolean
  measuredReimbursement: number
  measuredContractedReimbursement: number
  measuredEstimatedReimbursement: number
  reimbursementCoverage: { withRate: number; estimated: number; totalCases: number }
  avgCoveredCaseReimbursement: number
  annualCaseVolume: number
  avgMarginPct: number | null
  contractedMarginPct: number | null
  categories: AnalysisCategoryRow[]
  vendors: AnalysisVendorRow[]
  topVendorConcentrationPct: number
  hasData: boolean
}


const MS_PER_MONTH = (365.25 / 12) * 24 * 60 * 60 * 1000

function parseScopeDate(value: string | undefined, label: string): Date | null {
  if (!value) return null
  const d = new Date(value)
  if (Number.isNaN(d.getTime())) {
    throw new Error(`Invalid ${label} date for analysis window`)
  }
  return d
}

export async function getFacilityAnalysisData(
  scope?: AnalysisDataScope,
): Promise<FacilityAnalysisData> {
  const { facility } = await requireFacility()

  const scopeEnd = parseScopeDate(scope?.end, "end")
  const scopeStart = parseScopeDate(scope?.start, "start")
  let windowStart: Date
  let windowEnd: Date
  if (scopeStart || scopeEnd) {
    windowEnd = scopeEnd ?? new Date()
    if (scopeStart) {
      windowStart = scopeStart
    } else {
      windowStart = new Date(windowEnd)
      windowStart.setMonth(windowStart.getMonth() - 12)
    }
    if (windowStart.getTime() > windowEnd.getTime()) {
      throw new Error("Analysis window start must be before its end")
    }
  } else {
    ;({ start: windowStart, end: windowEnd } = getTrailing12MonthWindow())
  }

  const selectedCategories = (scope?.categories ?? [])
    .map((c) =>
      c === UNCATEGORIZED_CATEGORY ? c : canonicalizeCategoryName(c),
    )
    .filter(Boolean)
  const selectedSet =
    selectedCategories.length > 0 ? new Set(selectedCategories) : null

  const [cogRows, cases, cptRateSchedule] = await Promise.all([
    prisma.cOGRecord.findMany({
      where: {
        facilityId: facility.id,
        transactionDate: { gte: windowStart, lte: windowEnd },
      },
      select: {
        category: true,
        quantity: true,
        extendedPrice: true,
        vendorId: true,
        vendor: { select: { name: true, displayName: true } },
      },
    }),
    prisma.case.findMany({
      where: {
        facilityId: facility.id,
        dateOfSurgery: { gte: windowStart, lte: windowEnd },
      },
      select: {
        totalSpend: true,
        totalReimbursement: true,
        payorClass: true,
        payorContractId: true,
        primaryCptCode: true,
        dateOfSurgery: true,
        procedures: { select: { cptCode: true } },
      },
    }),
    loadPayorRateSchedule(facility.id),
  ])

  let totalSpend = 0
  let unfilteredWindowSpend = 0
  const categoryAgg = new Map<string, { spend: number; qty: number }>()
  const vendorAgg = new Map<string, { name: string; spend: number }>()
  const availableAgg = new Map<string, number>()

  for (const r of cogRows) {
    const spend = Number(r.extendedPrice ?? 0)
    const bucket =
      (r.category ? canonicalizeCategoryName(r.category) : "") ||
      UNCATEGORIZED_CATEGORY

    availableAgg.set(bucket, (availableAgg.get(bucket) ?? 0) + spend)
    unfilteredWindowSpend += spend

    if (selectedSet && !selectedSet.has(bucket)) {
      continue
    }

    totalSpend += spend

    const cur = categoryAgg.get(bucket) ?? { spend: 0, qty: 0 }
    cur.spend += spend
    cur.qty += r.quantity ?? 0
    categoryAgg.set(bucket, cur)

    if (r.vendorId) {
      const name = r.vendor?.displayName ?? r.vendor?.name ?? "Unknown vendor"
      const cur = vendorAgg.get(r.vendorId) ?? { name, spend: 0 }
      cur.spend += spend
      vendorAgg.set(r.vendorId, cur)
    }
  }

  const totalCategorizedSpend =
    [...categoryAgg.values()].reduce((s, c) => s + c.spend, 0) || 1
  const totalQty =
    [...categoryAgg.values()].reduce((s, c) => s + c.qty, 0) || 1
  const totalVendorSpend =
    [...vendorAgg.values()].reduce((s, v) => s + v.spend, 0) || 1

  const isDefaultWindow = !scopeStart && !scopeEnd
  const windowMonths = isDefaultWindow
    ? 12
    : Math.max(
        1 / 30,
        (windowEnd.getTime() - windowStart.getTime()) / MS_PER_MONTH,
      )
  const avgMonthlySpend = totalSpend / windowMonths
  const annualizedVendorSpend = avgMonthlySpend * 12
  const annualizedUnfilteredSpend = (unfilteredWindowSpend / windowMonths) * 12
  const pricedCases = cases.map((c) => ({
    totalSpend: Number(c.totalSpend),
    ...pricedCaseFields(
      resolveCaseReimbursement(
        {
          storedReimbursement: Number(c.totalReimbursement),
          payorClass: c.payorClass,
          payorContractId: c.payorContractId,
          primaryCptCode: c.primaryCptCode,
          procedureCptCodes: c.procedures.map((p) => p.cptCode),
        },
        cptRateSchedule,
        c.dateOfSurgery,
      ),
    ),
  }))
  const split = reimbursementBasisSplit(pricedCases)
  const margin = pricedCaseMargin(pricedCases)
  const sumReimbursement = split.pricedReimbursement
  const casesWithRate = split.pricedCaseCount

  const annualizeFactor = 12 / windowMonths
  const annualizedReimbursement = sumReimbursement * annualizeFactor

  const revenueIsImplied = annualizedReimbursement <= annualizedUnfilteredSpend
  const netRevenue = revenueIsImplied
    ? annualizedUnfilteredSpend / IMPLIED_SUPPLY_COST_PCT
    : annualizedReimbursement

  const avgMarginPct = margin.marginPct === null ? null : margin.marginPct / 100
  const contractedMarginPct =
    split.contractedMarginPct === null ? null : split.contractedMarginPct / 100

  const categories: AnalysisCategoryRow[] = [...categoryAgg.entries()]
    .map(([category, c]) => ({
      category,
      spendShare: c.spend / totalCategorizedSpend,
      asp: c.qty > 0 ? c.spend / c.qty : 0,
      volumeShare: c.qty / totalQty,
    }))
    .sort((a, b) => b.spendShare - a.spendShare)

  const vendors: AnalysisVendorRow[] = [...vendorAgg.values()]
    .map((v) => ({ vendor: v.name, spendShare: v.spend / totalVendorSpend }))
    .sort((a, b) => b.spendShare - a.spendShare)

  const topVendorConcentrationPct = vendors[0]?.spendShare ?? 0

  const availableCategories = [...availableAgg.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([category]) => category)

  return serialize({
    currentVendorSpend: totalSpend,
    windowStart: windowStart.toISOString(),
    windowEnd: windowEnd.toISOString(),
    windowMonths,
    avgMonthlySpend,
    annualizedVendorSpend,
    availableCategories,
    netRevenue,
    revenueIsImplied,
    measuredReimbursement: annualizedReimbursement,
    measuredContractedReimbursement: split.contractedReimbursement * annualizeFactor,
    measuredEstimatedReimbursement: split.estimatedReimbursement * annualizeFactor,
    reimbursementCoverage: {
      withRate: casesWithRate,
      estimated: split.estimatedCaseCount,
      totalCases: cases.length,
    },
    avgCoveredCaseReimbursement:
      casesWithRate > 0 ? sumReimbursement / casesWithRate : 0,
    annualCaseVolume:
      cases.length > 0
        ? Math.max(1, Math.round(cases.length * annualizeFactor))
        : 0,
    avgMarginPct,
    contractedMarginPct,
    categories,
    vendors,
    topVendorConcentrationPct,
    hasData: cogRows.length > 0,
  })
}

export async function getFacilityAnalysisDataSafe(
  scope?: AnalysisDataScope,
): Promise<SafeResult<FacilityAnalysisData>> {
  return toSafeResult("getFacilityAnalysisData", { scope }, () =>
    getFacilityAnalysisData(scope),
  )
}
