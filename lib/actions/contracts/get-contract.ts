"use server"

import { prisma } from "@/lib/db"
import { requireFacility } from "@/lib/actions/auth"
import { serialize } from "@/lib/serialize"
import { contractOwnershipWhere } from "@/lib/actions/contracts-auth"
import { sumCollectedRebates } from "@/lib/contracts/rebate-collected-filter"
import {
  sumEarnedRebatesLifetime,
  sumEarnedRebatesYTD,
} from "@/lib/contracts/rebate-earned-filter"
import { buildUnionCategoryWhereClause } from "@/lib/contracts/cog-category-filter"
import {
  accrualSpendWhere,
  loadCarveOutSpendExclusion,
} from "@/lib/contracts/accrual-spend-filter"
import { hasSpendDollarTierLadder } from "@/lib/contracts/tier-metric"
import {
  loadContractOpenPeriodProjection,
  loadTermOpenWindowSpend,
  openPeriodTermState,
} from "@/lib/contracts/open-period-projection"
import { paidShare } from "@/lib/contracts/accrual"
import { facilityCogCategoryUniverse } from "@/lib/contracts/cog-category-universe"
import {
  applyConfirmedCategoryMapToNames,
  loadConfirmedCategoryMap,
} from "@/lib/categories/resolve"
import { contractVendorIds } from "@/lib/contracts/contract-vendor-ids"
import { getTrailing12MonthWindow } from "@/lib/dates/trailing-window"
import {
  cogFacilityWhere,
  contractAccrualFacilityIds,
} from "@/lib/contracts/contract-facility-scope"
import { isThresholdTermType } from "@/lib/contracts/threshold-tier-payout"

export async function getContract(
  id: string,
  options?: { periodId?: string },
) {
  const { facility } = await requireFacility()

  const period = options?.periodId
    ? await prisma.contractPeriod.findFirst({
        where: { id: options.periodId, contractId: id },
        select: { periodStart: true, periodEnd: true },
      })
    : null

  const contract = await prisma.contract.findUniqueOrThrow({
    where: contractOwnershipWhere(id, facility.id),
    include: {
      vendor: { select: { id: true, name: true, logoUrl: true, contactName: true, contactEmail: true } },
      productCategory: { select: { id: true, name: true } },
      terms: {
        include: { tiers: { orderBy: { tierNumber: "asc" } } },
        orderBy: { createdAt: "asc" },
      },
      documents: { orderBy: { uploadDate: "desc" } },
      contractFacilities: {
        include: { facility: { select: { id: true, name: true } } },
      },
      contractCategories: {
        select: {
          productCategoryId: true,
          productCategory: { select: { id: true, name: true } },
        },
      },
      rebates: {
        where: period
          ? { payPeriodEnd: { gte: period.periodStart, lte: period.periodEnd } }
          : undefined,
        select: {
          id: true,
          rebateEarned: true,
          rebateCollected: true,
          payPeriodEnd: true,
          collectionDate: true,
        },
      },
      periods: { orderBy: { periodStart: "asc" } },
      createdBy: { select: { id: true, name: true } },
    },
  })

  const today = new Date()
  const rebateEarned = sumEarnedRebatesLifetime(contract.rebates, today)
  const rebateEarnedYTD = sumEarnedRebatesYTD(contract.rebates, today)
  const rebateCollected = sumCollectedRebates(contract.rebates)

  const { start: windowStart, end: windowEnd } = getTrailing12MonthWindow()
  const detailVendorIds = contractVendorIds(contract)
  const spendFacilityIds = contractAccrualFacilityIds(contract, facility.id)
  const detailCogUniverse = await facilityCogCategoryUniverse(spendFacilityIds)
  const detailUnionCategoryWhere = buildUnionCategoryWhereClause(
    (contract.terms ?? []).map((t) => ({
      appliesTo: t.appliesTo,
      categories: t.categories,
    })),
    detailCogUniverse,
  )
  const [cogAgg, cogVendorAgg, periodAgg] = await Promise.all([
    prisma.cOGRecord.aggregate({
      where: {
        ...cogFacilityWhere(spendFacilityIds),
        ...accrualSpendWhere(contract.id),
        transactionDate: { gte: windowStart, lte: windowEnd },
      },
      _sum: { extendedPrice: true },
    }),
    prisma.cOGRecord.aggregate({
      where: {
        ...cogFacilityWhere(spendFacilityIds),
        vendorId: { in: detailVendorIds },
        transactionDate: { gte: windowStart, lte: windowEnd },
        ...detailUnionCategoryWhere,
      },
      _sum: { extendedPrice: true },
    }),
    prisma.contractPeriod.aggregate({
      where: {
        contractId: contract.id,
        ...(period
          ? {
              periodStart: { gte: period.periodStart },
              periodEnd: { lte: period.periodEnd },
            }
          : {
              periodEnd: { gte: windowStart, lte: windowEnd },
            }),
      },
      _sum: { totalSpend: true },
    }),
  ])
  const cogSpend = Number(cogAgg._sum.extendedPrice ?? 0)
  const cogVendorSpend = Number(cogVendorAgg._sum.extendedPrice ?? 0)
  const periodSpend = Number(periodAgg._sum.totalSpend ?? 0)
  const currentSpendSource: "periods" | "contract" | "none" =
    periodSpend > 0 ? "periods" : cogSpend > 0 ? "contract" : "none"
  const currentSpend = periodSpend > 0 ? periodSpend : cogSpend
  const vendorScopeSpend = cogVendorSpend

  const termScopedSpend: Record<string, number> = {}
  const termPaidShare: Record<string, number> = {}
  const termTierState: Record<string, { tierSpend: number; tierAchieved: number }> = {}
  const terms = contract.terms ?? []
  if (terms.length > 0) {
    const openProjection = terms.some((t) => hasSpendDollarTierLadder(t))
      ? await loadContractOpenPeriodProjection(contract, facility.id, today)
      : null
    const carveOutExclusion = await loadCarveOutSpendExclusion(contract.id, terms)
    for (const t of terms) {
      const state =
        openProjection && hasSpendDollarTierLadder(t)
          ? openPeriodTermState(openProjection, t.id)
          : null
      const spend = state
        ? { qualifying: state.qualifyingSpend, paying: state.payingSpend }
        : await loadTermOpenWindowSpend({
            contract,
            term: t,
            facilityIds: spendFacilityIds,
            cogCategoryUniverse: detailCogUniverse,
            carveOutExclusion,
            thresholdContractCategoryName: isThresholdTermType(t.termType)
              ? (contract.productCategory?.name ?? null)
              : undefined,
            asOf: today,
          })
      termScopedSpend[t.id] = spend.qualifying
      if (state) termTierState[t.id] = { tierSpend: state.tierSpend, tierAchieved: state.tierAchieved }
      termPaidShare[t.id] = spend.qualifying > 0 ? paidShare(spend.qualifying, spend.paying) : 1
    }
  }

  const additionalVendors =
    contract.additionalVendorIds && contract.additionalVendorIds.length > 0
      ? await prisma.vendor.findMany({
          where: { id: { in: contract.additionalVendorIds } },
          select: { id: true, name: true, displayName: true },
        })
      : []

  const confirmedCategoryMap = await loadConfirmedCategoryMap(facility.id).catch((err) => {
    console.warn(`[getContract] loadConfirmedCategoryMap failed:`, err)
    return new Map<string, string>()
  })
  const mapName = <T extends { name: string }>(pc: T | null): (T & { ownName: string }) | null =>
    pc
      ? {
          ...pc,
          name: applyConfirmedCategoryMapToNames([pc.name], confirmedCategoryMap)[0],
          ownName: pc.name,
        }
      : null
  const mappedTerms = (contract.terms ?? []).map((t) => ({
    ...t,
    categories: applyConfirmedCategoryMapToNames(
      t.categories ?? [],
      confirmedCategoryMap,
    ),
  }))
  const mappedProductCategory = mapName(contract.productCategory ?? null)
  const mappedContractCategories = (contract.contractCategories ?? []).map(
    (cc) => ({
      ...cc,
      productCategory: mapName(cc.productCategory),
    }),
  )

  return serialize({
    ...contract,
    terms: mappedTerms,
    productCategory: mappedProductCategory,
    contractCategories: mappedContractCategories,
    rebateEarned,
    rebateEarnedYTD,
    rebateCollected,
    currentSpend,
    currentSpendSource,
    vendorScopeSpend,
    termScopedSpend,
    termPaidShare,
    termTierState,
    additionalVendors,
  })
}
