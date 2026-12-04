"use server"

import { prisma } from "@/lib/db"
import { requireVendorDivisionScope } from "@/lib/divisions/caller-divisions"
import {
  contractsPrimaryOwnedByVendor,
  primaryContractOwnershipWhereVendor,
} from "@/lib/actions/contracts-vendor-auth"
import { serialize } from "@/lib/serialize"
import {
  buildLedgerRebateCalcAudit,
  type LedgerRebateCalcAudit,
} from "@/lib/reports/ledger-audit"
import { loadContractOpenPeriodProjection } from "@/lib/contracts/open-period-projection"
import {
  cogFacilityWhere,
  contractParticipatingFacilityIds,
} from "@/lib/contracts/contract-facility-scope"
import { loadCarveOutSpendExclusion } from "@/lib/contracts/accrual-spend-filter"
import {
  openPeriodLadderTerm,
  openPeriodTierProgress,
  type OpenPeriodTierProgress,
} from "@/lib/contracts/open-period-tier-progress"

const DAY_MS = 86_400_000
const VENDOR_AUDIT_LINE_QUERY_CAP = 5_000

export async function getVendorRebateCalculationAudit(
  contractId: string,
): Promise<LedgerRebateCalcAudit & { openPeriod: OpenPeriodTierProgress | null }> {
  const { vendor, divisionIds } = await requireVendorDivisionScope()

  const contract = await prisma.contract.findFirst({
    where: primaryContractOwnershipWhereVendor(contractId, vendor.id, divisionIds),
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

  if (!contract) {
    throw new Error("Contract not found")
  }

  const asOf = new Date()
  const [projection, carveOut, rebates] = await Promise.all([
    loadContractOpenPeriodProjection(contract, null, asOf, "contract"),
    loadCarveOutSpendExclusion(contract.id, contract.terms),
    prisma.rebate.findMany({
      where: {
        contractId: contract.id,
        contract: contractsPrimaryOwnedByVendor(vendor.id, divisionIds),
      },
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
  const progress = openPeriodTierProgress(contract, projection, asOf, asOf)
  const openPeriod = progress ? { ...progress, latestFeedDate: null } : null
  const ladderTerm =
    openPeriodLadderTerm(contract.terms, projection) ?? contract.terms[0] ?? null

  const windowStart = openPeriod
    ? new Date(openPeriod.periodStart)
    : contract.effectiveDate
  const windowEnd = openPeriod
    ? new Date(openPeriod.periodEnd)
    : contract.expirationDate
  const facilityIds = contractParticipatingFacilityIds(contract)
  const lines =
    facilityIds.length === 0
      ? []
      : await prisma.cOGRecord.findMany({
          where: {
            contractId: contract.id,
            ...cogFacilityWhere(facilityIds),
            transactionDate: {
              gte: windowStart,
              lt: new Date(windowEnd.getTime() + DAY_MS),
            },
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
          orderBy: [{ transactionDate: "desc" }, { id: "asc" }],
          take: VENDOR_AUDIT_LINE_QUERY_CAP,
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
