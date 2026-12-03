"use server"

import { prisma } from "@/lib/db"
import { requireFacility } from "@/lib/actions/auth"
import { contractOwnershipWhere } from "@/lib/actions/contracts-auth"
import { serialize } from "@/lib/serialize"
import {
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
import {
  openPeriodLadderTerm,
  openPeriodTierProgress,
  type OpenPeriodTierProgress,
} from "@/lib/contracts/open-period-tier-progress"

const DAY_MS = 86_400_000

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
    loadContractOpenPeriodProjection(contract, facility.id, asOf),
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

  const windowStart = openPeriod
    ? new Date(openPeriod.periodStart)
    : contract.effectiveDate
  const windowEnd = openPeriod
    ? new Date(openPeriod.periodEnd)
    : contract.expirationDate
  const lines = await prisma.cOGRecord.findMany({
    where: {
      transactionDate: {
        gte: windowStart,
        lt: new Date(windowEnd.getTime() + DAY_MS),
      },
      OR: [
        { contractId: contract.id, ...cogFacilityWhere(facilityIds) },
        { facilityId: facility.id, vendorId: { in: contractVendorIds(contract) } },
      ],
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
    },
  })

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
  })

  return serialize({ ...audit, openPeriod })
}
