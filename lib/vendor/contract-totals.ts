import { prisma } from "@/lib/db"
import type { ContractStatus } from "@/lib/generated/prisma/client"
import {
  contractsOwnedByVendor,
  contractsPrimaryOwnedByVendor,
  pendingContractDivisionVisibleWhere,
} from "@/lib/actions/contracts-vendor-auth"
import {
  countContractLifecycle,
  effectiveContractStatus,
  isExpiringWithin,
} from "@/lib/contracts/lifecycle-status"
import { excludeProspectiveProposalRows } from "@/lib/prospective/proposal-rows"
import { VENDOR_EXPIRING_SOON_WINDOW_DAYS } from "@/lib/vendor/contract-hero-totals"
import type { VendorSubmittedForReview } from "@/lib/vendor/submitted-for-review-label"

export const SUBMITTED_FOR_REVIEW_STATUS = "submitted" as const

const ZERO_STATUS_COUNTS: Record<ContractStatus, number> = {
  active: 0,
  expired: 0,
  expiring: 0,
  draft: 0,
  pending: 0,
}

export interface VendorContractTotals {
  contractCount: number
  totalValue: number
  activeCount: number
  statusCounts: Record<ContractStatus, number>
  facilities: { id: string; name: string }[]
  facilitiesServed: number
  expiringSoonCount: number
  expiringSoonWindowDays: number
  submittedForReview: VendorSubmittedForReview
}

export async function loadVendorContractTotals(
  vendorId: string,
  divisionIds: string[] | undefined,
  now: Date,
): Promise<VendorContractTotals> {
  const portfolioWhere = contractsOwnedByVendor(vendorId, divisionIds)
  const primaryPortfolioWhere = contractsPrimaryOwnedByVendor(vendorId, divisionIds)

  const [portfolioCount, portfolioValueAgg, lifecycleRows, portfolioFacilities, submittedAgg] =
    await Promise.all([
      prisma.contract.count({ where: portfolioWhere }),
      prisma.contract.aggregate({
        where: primaryPortfolioWhere,
        _sum: { totalValue: true },
      }),
      prisma.contract.findMany({
        where: portfolioWhere,
        select: { status: true, effectiveDate: true, expirationDate: true },
      }),
      prisma.facility.findMany({
        where: { contracts: { some: portfolioWhere } },
        select: { id: true, name: true },
        orderBy: { name: "asc" },
      }),
      prisma.pendingContract.aggregate({
        where: {
          AND: [
            { vendorId, status: SUBMITTED_FOR_REVIEW_STATUS },
            excludeProspectiveProposalRows(),
            pendingContractDivisionVisibleWhere(divisionIds),
          ],
        },
        _count: { _all: true },
        _sum: { totalValue: true },
      }),
    ])

  const rows = lifecycleRows ?? []
  const statusCounts: Record<ContractStatus, number> = { ...ZERO_STATUS_COUNTS }
  for (const row of rows) {
    statusCounts[effectiveContractStatus(row, now)] += 1
  }
  const lifecycle = countContractLifecycle(rows, now)
  const expiringSoonCount = rows.filter((row) =>
    isExpiringWithin(row, VENDOR_EXPIRING_SOON_WINDOW_DAYS, now),
  ).length

  return {
    contractCount: portfolioCount,
    totalValue: Number(portfolioValueAgg._sum.totalValue ?? 0),
    activeCount: lifecycle.active,
    statusCounts,
    facilities: portfolioFacilities,
    facilitiesServed: portfolioFacilities.length,
    expiringSoonCount,
    expiringSoonWindowDays: VENDOR_EXPIRING_SOON_WINDOW_DAYS,
    submittedForReview: {
      count: submittedAgg._count._all,
      totalValue: Number(submittedAgg._sum.totalValue ?? 0),
    },
  }
}
