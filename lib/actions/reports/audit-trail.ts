"use server"

import { prisma } from "@/lib/db"
import { requireFacility } from "@/lib/actions/auth"
import { contractOwnershipWhere } from "@/lib/actions/contracts-auth"
import { serialize } from "@/lib/serialize"
import {
  auditLineDateRange,
  buildLedgerRebateCalcAudit,
  type LedgerRebateCalcAudit,
} from "@/lib/reports/ledger-audit"
import { loadContractOpenPeriodProjection } from "@/lib/contracts/open-period-projection"
import { loadLatestFeedDate } from "@/lib/contracts/facility-feed-freshness"
import {
  cogFacilityWhere,
  contractAccrualFacilityIds,
} from "@/lib/contracts/contract-facility-scope"
import { contractVendorIds } from "@/lib/contracts/contract-vendor-ids"
import { loadCarveOutSpendExclusion } from "@/lib/contracts/accrual-spend-filter"
import { buildUnionCategoryWhereClause } from "@/lib/contracts/cog-category-filter"
import { facilityCogCategoryUniverse } from "@/lib/contracts/cog-category-universe"
import {
  openPeriodLadderTerm,
  openPeriodTierProgress,
  type OpenPeriodTierProgress,
} from "@/lib/contracts/open-period-tier-progress"

export async function getRebateCalculationAudit(
  contractId: string,
): Promise<LedgerRebateCalcAudit & { openPeriod: OpenPeriodTierProgress | null }> {
  const { facility } = await requireFacility()

  const contract = await prisma.contract.findFirstOrThrow({
    where: contractOwnershipWhere(contractId, facility.id),
    include: {
      vendor: { select: { id: true, name: true } },
      productCategory: { select: { name: true } },
      contractFacilities: { select: { facilityId: true } },
      terms: {
        orderBy: { effectiveStart: "asc" },
        include: {
          tiers: { orderBy: { tierNumber: "asc" } },
        },
      },
    },
  })

  const asOf = new Date()
  const facilityIds = contractAccrualFacilityIds(contract, facility.id)
  const [projection, latestFeedDate, carveOut, rebates] = await Promise.all([
    loadContractOpenPeriodProjection(contract, facility.id, asOf, "accrual"),
    loadLatestFeedDate(facilityIds, asOf),
    loadCarveOutSpendExclusion(contract.id, contract.terms),
    prisma.rebate.findMany({
      where: { contractId: contract.id },
      select: {
        id: true,
        payPeriodStart: true,
        payPeriodEnd: true,
        rebateEarned: true,
        rebateCollected: true,
        collectionDate: true,
        notes: true,
      },
    }),
  ])
  const openPeriod = openPeriodTierProgress(contract, projection, asOf, latestFeedDate)
  const ladderTerm =
    openPeriodLadderTerm(contract.terms, projection) ?? contract.terms[0] ?? null

  const lineDates = auditLineDateRange({
    openPeriod,
    effectiveDate: contract.effectiveDate,
    expirationDate: contract.expirationDate,
    asOf,
  })
  const vendorIds = contractVendorIds(contract)
  const lines = await prisma.cOGRecord.findMany({
    where: {
      transactionDate: lineDates,
      ...cogFacilityWhere(facilityIds),
      OR: [{ contractId: contract.id }, { vendorId: { in: vendorIds } }],
    },
    select: {
      id: true,
      poNumber: true,
      vendorItemNo: true,
      inventoryDescription: true,
      transactionDate: true,
      extendedPrice: true,
      contractId: true,
      matchStatus: true,
      vendorId: true,
      category: true,
    },
  })
  const categoryWhere = buildUnionCategoryWhereClause(
    contract.terms.map((t) => ({ appliesTo: t.appliesTo, categories: t.categories })),
    await facilityCogCategoryUniverse(facilityIds),
  )

  const audit = buildLedgerRebateCalcAudit({
    contract: {
      id: contract.id,
      name: contract.name,
      vendor: contract.vendor.name,
      type: contract.contractType,
      effectiveDate: contract.effectiveDate,
      expirationDate: contract.expirationDate,
    },
    ladderTiers: ladderTerm?.tiers ?? [],
    openPeriod,
    lines,
    carveOut,
    rebates,
    asOf,
    accrualScope: {
      vendorIds,
      categories: categoryWhere.category ? new Set(categoryWhere.category.in) : null,
    },
  })

  return serialize({ ...audit, openPeriod })
}
