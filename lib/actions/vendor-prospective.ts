"use server"

import { prisma } from "@/lib/db"
import { getTrailing12MonthWindow } from "@/lib/dates/trailing-window"
import type { Prisma } from "@/lib/generated/prisma/client"
import { requireVendor } from "@/lib/actions/auth"
import { requireCanMutate } from "@/lib/actions/auth-permissions"
import { serialize } from "@/lib/serialize"
import { onlyProspectiveProposalRows } from "@/lib/prospective/proposal-rows"
import { dealConstructSchema } from "@/lib/prospective/deal-construct-schema"
import {
  callerVendorDivisionIds,
  divisionScopeWhere,
  requireVendorDivisionScope,
} from "@/lib/divisions/caller-divisions"
import {
  divisionCategoryKeySet,
  categoryInDivisionScope,
} from "@/lib/divisions/category-scope"
import {
  pricedCaseFields,
  resolveCaseReimbursement,
} from "@/lib/case-costing/cpt-rate-map"
import { reimbursementBasisSplit } from "@/lib/case-costing/priced-margin"
import { loadPayorRateSchedule } from "@/lib/case-costing/payor-rate-schedule"
import { vendorRelatedFacilityWhere } from "@/lib/vendors/related-facilities"
import { canonicalizeCategoryName } from "@/lib/contracts/category-canonical"
import { normalizeSku } from "@/lib/contracts/normalize-sku"
import { vendorCogScopedByDivisions } from "@/lib/contracts/vendor-cog-scope"
import {
  filterRowsToCategories,
  loadFacilityCogForCallerVendor,
  sumFacilityVendorSpend,
} from "@/lib/vendors/facility-vendor-spend"
import {
  dealAssumptionsSchema,
  fractionToWholePct,
  type DealAssumptions,
} from "@/lib/prospective/deal-assumptions"
import {
  analyzeVendorProspective,
  type BenchmarkDataPoint,
  type CapitalDealDetails,
  type VendorContractVariant,
  type VendorFacilityType,
  type VendorPricingScenario,
  type VendorProspectiveInput,
  type VendorProspectiveResult,
} from "@/lib/prospective-analysis/vendor-prospective-analyzer"
import {
  computeDealScore,
  dealScoreComponentsSchema,
  type DealScoreBreakdown,
} from "@/lib/prospective-analysis/deal-score"
import { z } from "zod"

export interface PersistedDealConstruct {
  benchmarkId: string | null
  productName: string
  category?: string
  current: number
  floor: number
  target: number
  ask: number
  annualVolume: number
  rebatePercent: number
}


export interface VendorProspectiveAnalysisInput {
  facilityId: string
  contractVariant: VendorContractVariant
  pricingScenarios: VendorPricingScenario[]
  targetGrossMarginPercent: number
  minimumAcceptableGrossMarginPercent: number
  internalUnitCost?: number
  facilityEstimatedAnnualSpend?: number
  facilityCurrentVendorShare?: number
  facilityCurrentVendorRevenue?: number
  estimatedSpendCategory?: string
  estimatedCategorySpends?: { category: string; spend: number | null }[]
  targetVendorShare?: number
  capitalDetails?: CapitalDealDetails
  constructs?: PersistedDealConstruct[]
  currentAnnualSpend?: number
  proposalRowId?: string
}

export interface VendorProspectiveAnalysisResult
  extends VendorProspectiveResult {
  dealScore: DealScoreBreakdown
}

export async function getVendorRelatedFacilities(): Promise<
  { id: string; name: string }[]
> {
  const { vendor } = await requireVendor()
  const facilities = await prisma.facility.findMany({
    where: { status: "active", ...vendorRelatedFacilityWhere(vendor.id) },
    select: { id: true, name: true },
    orderBy: { name: "asc" },
  })
  return serialize(facilities)
}

export interface VendorFacilityCurrentState {
  facilityId: string
  facilityName: string
  mode: "one_way" | "two_way"
  currentVendorSpend: number
  annualCaseVolume: number
  measuredReimbursement: number
  reimbursementCoverage: { withRate: number; totalCases: number }
  hasData: boolean
}

export async function getFacilityCurrentStateForVendor(
  facilityId: string,
): Promise<VendorFacilityCurrentState> {
  const { vendor, divisionIds } = await requireVendorDivisionScope()

  const facility = await prisma.facility.findFirst({
    where: { id: facilityId, ...vendorRelatedFacilityWhere(vendor.id) },
    select: { id: true, name: true },
  })
  if (!facility) {
    throw new Error(
      "Facility not found or not related to your organization",
    )
  }

  const connection = await prisma.connection.findFirst({
    where: {
      facilityId,
      vendorId: vendor.id,
      status: "accepted",
      mode: "two_way",
    },
    select: { id: true },
  })
  const { start, end } = getTrailing12MonthWindow()
  if (!connection) {
    const ownSales = await prisma.vendorCogRecord.aggregate({
      where: {
        AND: [
          vendorCogScopedByDivisions(vendor.id, divisionIds),
          { facilityId, transactionDate: { gte: start, lte: end } },
        ],
      },
      _sum: { extendedPrice: true },
      _count: { _all: true },
    })
    return serialize({
      facilityId: facility.id,
      facilityName: facility.name,
      mode: "one_way" as const,
      currentVendorSpend: Number(ownSales._sum.extendedPrice ?? 0),
      annualCaseVolume: 0,
      measuredReimbursement: 0,
      reimbursementCoverage: { withRate: 0, totalCases: 0 },
      hasData: ownSales._count._all > 0,
    })
  }

  const [vendorRows, cases, cptRateSchedule] = await Promise.all([
    loadFacilityCogForCallerVendor({
      facilityId,
      vendorId: vendor.id,
      divisionIds,
      start,
      end,
    }),
    prisma.case.findMany({
      where: { facilityId },
      select: {
        totalReimbursement: true,
        payorClass: true,
        payorContractId: true,
        primaryCptCode: true,
        dateOfSurgery: true,
        procedures: { select: { cptCode: true } },
      },
    }),
    loadPayorRateSchedule(facilityId),
  ])

  const totalSpend = sumFacilityVendorSpend(vendorRows)

  let minSurgeryMs = Number.POSITIVE_INFINITY
  let maxSurgeryMs = Number.NEGATIVE_INFINITY
  for (const c of cases) {
    const t = c.dateOfSurgery.getTime()
    if (t < minSurgeryMs) minSurgeryMs = t
    if (t > maxSurgeryMs) maxSurgeryMs = t
  }
  const split = reimbursementBasisSplit(
    cases.map((c) => ({
      totalSpend: 0,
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
    })),
  )

  const spanYears =
    cases.length > 0
      ? Math.max(1, (maxSurgeryMs - minSurgeryMs) / (365.25 * 86_400_000))
      : 1

  return serialize({
    facilityId: facility.id,
    facilityName: facility.name,
    mode: "two_way" as const,
    currentVendorSpend: totalSpend,
    annualCaseVolume: Math.round(cases.length / spanYears),
    measuredReimbursement: split.pricedReimbursement,
    reimbursementCoverage: { withRate: split.pricedCaseCount, totalCases: cases.length },
    hasData: vendorRows.length > 0,
  })
}

export interface FacilityActualsItem {
  sku: string
  avgUnitPrice: number
  annualQty: number
}

export type FacilityActualsForVendor =
  | { mode: "one_way" }
  | {
      mode: "two_way"
      items: FacilityActualsItem[]
      currentSharePct: number | null
      categorySpend: number | null
      uncategorizedSpend: number
    }

export async function getFacilityActualsForVendor(
  facilityId: string,
  itemNumbers: string[],
): Promise<FacilityActualsForVendor> {
  const { vendor, user } = await requireVendor()

  const facility = await prisma.facility.findFirst({
    where: { id: facilityId, ...vendorRelatedFacilityWhere(vendor.id) },
    select: { id: true },
  })
  if (!facility) {
    throw new Error("Facility not found or not related to your organization")
  }

  const connection = await prisma.connection.findFirst({
    where: {
      facilityId,
      vendorId: vendor.id,
      status: "accepted",
      mode: "two_way",
    },
    select: { id: true },
  })
  if (!connection) return { mode: "one_way" }

  const divisionIds = await callerVendorDivisionIds(user.id, vendor.id)

  const wanted = new Set(
    itemNumbers.map((s) => normalizeSku(s)).filter((s) => s.length > 0),
  )
  const { start, end } = getTrailing12MonthWindow()

  const [scopedRows, facilityCategoryGroups] = await Promise.all([
    loadFacilityCogForCallerVendor({
      facilityId,
      vendorId: vendor.id,
      divisionIds,
      start,
      end,
    }),
    prisma.cOGRecord.groupBy({
      by: ["category"],
      where: { facilityId, transactionDate: { gte: start, lte: end } },
      _sum: { extendedPrice: true },
    }),
  ])

  const vendorSpend = sumFacilityVendorSpend(scopedRows)
  const vendorCategories = new Set<string>()
  let categorizedVendorSpend = 0
  const bySku = new Map<string, { spend: number; qty: number }>()
  for (const r of scopedRows) {
    const spend = Number(r.extendedPrice ?? 0)
    const canon = canonicalizeCategoryName(r.category ?? "")
    if (canon !== "") {
      vendorCategories.add(canon)
      categorizedVendorSpend += spend
    }
    const key = normalizeSku(r.vendorItemNo)
    if (!key || !wanted.has(key)) continue
    const cur = bySku.get(key) ?? { spend: 0, qty: 0 }
    cur.spend += spend
    cur.qty += r.quantity ?? 0
    bySku.set(key, cur)
  }

  const items: FacilityActualsItem[] = [...bySku.entries()]
    .filter(([, v]) => v.qty > 0)
    .map(([sku, v]) => ({
      sku,
      avgUnitPrice: v.spend / v.qty,
      annualQty: v.qty,
    }))

  let categorySpend: number | null = null
  if (vendorCategories.size > 0) {
    categorySpend = facilityCategoryGroups
      .filter((g) => vendorCategories.has(canonicalizeCategoryName(g.category ?? "")))
      .reduce((s, g) => s + Number(g._sum?.extendedPrice ?? 0), 0)
    if (!(categorySpend > 0)) categorySpend = null
  }

  const currentSharePct =
    categorySpend != null
      ? Math.round((categorizedVendorSpend / categorySpend) * 1000) / 10
      : null

  const result: FacilityActualsForVendor = {
    mode: "two_way",
    items,
    currentSharePct,
    categorySpend,
    uncategorizedSpend: Math.max(0, vendorSpend - categorizedVendorSpend),
  }
  return serialize(result)
}

export async function getVendorProspectiveAnalysis(
  input: VendorProspectiveAnalysisInput,
): Promise<VendorProspectiveAnalysisResult> {
  const { vendor, divisionIds } = await requireVendorDivisionScope()
  await requireCanMutate()
  const divisionScope = await divisionScopeWhere(divisionIds)
  const divisionCategoryKeys = await divisionCategoryKeySet(divisionIds)

  try {
    return await runAnalysis(vendor, input, divisionIds, divisionScope, divisionCategoryKeys)
  } catch (err) {
    console.error("[getVendorProspectiveAnalysis]", err, {
      vendorId: vendor.id,
      facilityId: input.facilityId,
    })
    const reason = err instanceof Error ? err.message : "unknown error"
    if (reason.startsWith("Deal analysis failed:")) throw err
    throw new Error(`Deal analysis failed: ${reason}`)
  }
}

const NO_DIVISION_CATEGORIES_WARNING =
  "Your divisions have no product categories assigned, so your current sales at this facility can't be measured. Enter the facility's total category spend (or your current share %) for penetration figures."

async function backfillFacilityVendorSpend(input: {
  facilityId: string
  vendorId: string
  divisionIds: string[] | undefined
  divisionCategoryKeys: Set<string> | null
  categories: string[]
}): Promise<number | null> {
  if (input.divisionCategoryKeys !== null && input.divisionCategoryKeys.size === 0) return null
  const { start, end } = getTrailing12MonthWindow()
  const rows = await loadFacilityCogForCallerVendor({
    facilityId: input.facilityId,
    vendorId: input.vendorId,
    divisionIds: input.divisionIds,
    start,
    end,
  })
  return sumFacilityVendorSpend(filterRowsToCategories(rows, input.categories))
}

async function runAnalysis(
  vendor: { id: string },
  input: VendorProspectiveAnalysisInput,
  divisionIds: string[] | undefined,
  divisionScope: { vendorDivisionId?: { in: string[] } } = {},
  divisionCategoryKeys: Set<string> | null = null,
): Promise<VendorProspectiveAnalysisResult> {
  const facility = await prisma.facility.findFirst({
    where: {
      id: input.facilityId,
      ...vendorRelatedFacilityWhere(vendor.id),
    },
    select: { id: true, name: true, type: true },
  })
  if (!facility) {
    throw new Error(
      "Deal analysis failed: Facility not found or not related to your organization",
    )
  }

  const proposalRow = input.proposalRowId
    ? await prisma.pendingContract.findFirst({
        where: {
          id: input.proposalRowId,
          vendorId: vendor.id,
          ...onlyProspectiveProposalRows(),
          ...divisionScope,
        },
        select: { id: true, pricingData: true },
      })
    : null

  const proposalMeta = (proposalRow?.pricingData ?? {}) as Record<
    string,
    unknown
  >
  const proposalItemNos = Array.isArray(proposalMeta.pricingItems)
    ? (proposalMeta.pricingItems as { vendorItemNo?: unknown }[])
        .map((p) => p.vendorItemNo)
        .filter((n): n is string => typeof n === "string" && n.length > 0)
    : []
  const proposalCategories = Array.isArray(proposalMeta.productCategories)
    ? (proposalMeta.productCategories as unknown[]).filter(
        (c): c is string => typeof c === "string" && c.length > 0,
      )
    : []

  const scopeFilter: Prisma.ProductBenchmarkWhereInput[] = []
  if (proposalItemNos.length > 0)
    scopeFilter.push({ vendorItemNo: { in: proposalItemNos } })
  if (proposalCategories.length > 0)
    scopeFilter.push({ category: { in: proposalCategories } })

  const benchmarkRows = await prisma.productBenchmark.findMany({
    where: {
      vendorId: vendor.id,
      ...(scopeFilter.length > 0 ? { AND: [{ OR: scopeFilter }] } : {}),
    },
    select: {
      vendorItemNo: true,
      category: true,
      nationalAvgPrice: true,
    },
    orderBy: { vendorItemNo: "asc" },
    take: 200,
  })

  const benchmarks: BenchmarkDataPoint[] = benchmarkRows
    .filter((b) => categoryInDivisionScope(b.category, divisionCategoryKeys))
    .map((b) => ({
    vendorItemNo: b.vendorItemNo,
    category: b.category,
    nationalAvgPrice: b.nationalAvgPrice ? Number(b.nationalAvgPrice) : null,
    internalListPrice: null,
    internalUnitCost: null,
  }))

  const categoryRowSum = (input.estimatedCategorySpends ?? []).reduce(
    (acc, r) => acc + (r.spend ?? 0),
    0,
  )
  let facilityEstimatedAnnualSpend =
    input.facilityEstimatedAnnualSpend ??
    (categoryRowSum > 0 ? categoryRowSum : undefined)
  let facilityCurrentVendorRevenue: number | undefined =
    input.facilityCurrentVendorRevenue != null && input.facilityCurrentVendorRevenue > 0
      ? input.facilityCurrentVendorRevenue
      : undefined
  let backfillWarning: string | null = null
  if (facilityEstimatedAnnualSpend == null) {
    const backfill = await backfillFacilityVendorSpend({
      facilityId: facility.id,
      vendorId: vendor.id,
      divisionIds,
      divisionCategoryKeys,
      categories: [
        input.estimatedSpendCategory?.trim() ?? "",
        ...(input.estimatedCategorySpends ?? []).map((r) => r.category.trim()),
      ].filter((c) => c !== ""),
    })
    if (backfill === null) {
      backfillWarning = NO_DIVISION_CATEGORIES_WARNING
    } else {
      const vendorSpend = backfill
      facilityCurrentVendorRevenue ??= vendorSpend
      const share = input.facilityCurrentVendorShare
      if (share != null && share > 0) {
        facilityEstimatedAnnualSpend = vendorSpend / share
      } else {
        facilityEstimatedAnnualSpend = vendorSpend
        backfillWarning =
          "Facility total spend estimated from your own sales — penetration deltas are approximate. Supply a current share % or the facility's total category spend for accurate numbers."
      }
    }
  }

  const facilityType = mapFacilityType(facility.type)

  const analyzerInput: VendorProspectiveInput = {
    facilityId: facility.id,
    facilityName: facility.name,
    facilityType,
    contractVariant: input.contractVariant,
    pricingScenarios: input.pricingScenarios,
    benchmarks,
    internalUnitCost: input.internalUnitCost ?? null,
    facilityEstimatedAnnualSpend: facilityEstimatedAnnualSpend ?? 0,
    facilityCurrentVendorRevenue,
    facilityCurrentVendorShare: input.facilityCurrentVendorShare,
    targetVendorShare: input.targetVendorShare,
    capitalDetails: input.capitalDetails,
    targetGrossMarginPercent: input.targetGrossMarginPercent,
    minimumAcceptableGrossMarginPercent:
      input.minimumAcceptableGrossMarginPercent,
  }

  const result = analyzeVendorProspective(analyzerInput)
  if (backfillWarning) result.warnings.push(backfillWarning)

  const benchmarkMedianById = await resolveConstructBenchmarkMedians(
    vendor.id,
    input.constructs ?? [],
    divisionCategoryKeys,
  )
  const dealScore = deriveOverallScore(result, input, benchmarkMedianById)

  if (input.proposalRowId) {
    if (proposalRow) {
      const score = dealScore.overall
      const safeScoreComponents = dealScoreComponentsSchema.safeParse(
        dealScore.components,
      )
      const safeConstructs = z
        .array(dealConstructSchema)
        .safeParse(input.constructs ?? [])
      const safeAssumptions = dealAssumptionsSchema.safeParse({
        targetMarginPct: fractionToWholePct(input.targetGrossMarginPercent),
        floorMarginPct: fractionToWholePct(
          input.minimumAcceptableGrossMarginPercent,
        ),
        currentSharePct:
          input.facilityCurrentVendorShare != null
            ? fractionToWholePct(input.facilityCurrentVendorShare)
            : null,
        estimatedSpend: input.facilityEstimatedAnnualSpend ?? null,
        estimatedSpendCategory: input.estimatedSpendCategory ?? null,
        estimatedCategorySpends: input.estimatedCategorySpends ?? null,
        internalUnitCost: input.internalUnitCost ?? null,
        contractVariant: input.contractVariant,
        capital: input.capitalDetails
          ? {
              equipmentCost: input.capitalDetails.equipmentCost,
              annualMaintenanceCost:
                input.capitalDetails.annualMaintenanceCost ?? 0,
              termMonths: input.capitalDetails.termMonths ?? 60,
              interestRatePct: fractionToWholePct(
                input.capitalDetails.interestRate ?? 0.05,
              ),
              discountRatePct: fractionToWholePct(
                input.capitalDetails.discountRate ?? 0.1,
              ),
            }
          : null,
      } satisfies DealAssumptions)
      // auth-scope-scanner-skip: row authorized via vendor-scoped findFirst above
      await prisma.pendingContract.update({
        where: { id: proposalRow.id },
        data: {
          pricingData: JSON.parse(
            JSON.stringify({
              ...proposalMeta,
              dealScore: { score, scoredAt: new Date().toISOString() },
              ...(safeScoreComponents.success
                ? { scoreComponents: safeScoreComponents.data }
                : {}),
              dealConstructs: safeConstructs.success ? safeConstructs.data : [],
              dealCurrentAnnualSpend: input.currentAnnualSpend ?? 0,
              dealFacilityId: input.facilityId,
              dealTargetSharePct:
                input.targetVendorShare != null
                  ? input.targetVendorShare * 100
                  : null,
              dealCapitalRevenue: input.capitalDetails?.equipmentCost ?? null,
              ...(safeAssumptions.success
                ? { dealAssumptions: safeAssumptions.data }
                : {}),
            }),
          ) as Prisma.InputJsonValue,
        },
      })
    } else {
      result.warnings.push(
        "Could not attach the score to the selected proposal — it was not found (legacy proposals created before 2026-06-09 cannot be scored).",
      )
    }
  }

  const analysisResult: VendorProspectiveAnalysisResult = {
    ...result,
    dealScore,
  }
  return serialize(analysisResult)
}

async function resolveConstructBenchmarkMedians(
  vendorId: string,
  constructs: PersistedDealConstruct[],
  divisionCategoryKeys: Set<string> | null,
): Promise<Map<string, number>> {
  const ids = [
    ...new Set(
      constructs
        .map((c) => c.benchmarkId)
        .filter((id): id is string => typeof id === "string" && id.length > 0),
    ),
  ]
  const medianById = new Map<string, number>()
  if (ids.length === 0) return medianById

  const rows = await prisma.productBenchmark.findMany({
    where: { id: { in: ids }, vendorId },
    select: {
      id: true,
      category: true,
      percentile50: true,
      nationalAvgPrice: true,
    },
  })
  for (const b of rows) {
    if (!categoryInDivisionScope(b.category, divisionCategoryKeys)) continue
    const p50 = Number(b.percentile50 ?? 0)
    const median = p50 > 0 ? p50 : Number(b.nationalAvgPrice ?? 0)
    if (median > 0) medianById.set(b.id, median)
  }
  return medianById
}

function deriveOverallScore(
  result: VendorProspectiveResult,
  input: VendorProspectiveAnalysisInput,
  benchmarkMedianById: Map<string, number>,
): DealScoreBreakdown {
  return computeDealScore({
    recommendedGrossMargin:
      result.recommendedScenario?.grossMarginPercent ?? null,
    targetGrossMargin: input.targetGrossMarginPercent,
    floorGrossMargin: input.minimumAcceptableGrossMarginPercent,
    internalCostProvided:
      input.internalUnitCost != null && input.internalUnitCost > 0,
    constructs: (input.constructs ?? []).map((c) => ({
      targetUnitPrice: c.target,
      annualVolume: c.annualVolume,
      rebatePercent: c.rebatePercent,
      benchmarkMedian: c.benchmarkId
        ? (benchmarkMedianById.get(c.benchmarkId) ?? null)
        : null,
    })),
    currentShareFraction: input.facilityCurrentVendorShare ?? null,
    targetShareFraction: input.targetVendorShare ?? null,
    actualsPresent:
      input.facilityCurrentVendorRevenue != null &&
      input.facilityCurrentVendorRevenue > 0,
  })
}

function mapFacilityType(t: string): VendorFacilityType {
  switch (t) {
    case "hospital":
      return "HOSPITAL"
    case "asc":
    case "surgery_center":
      return "ASC"
    case "clinic":
      return "CLINIC"
    default:
      return "HOSPITAL"
  }
}
