import { prisma } from "@/lib/db"
import type { Prisma } from "@/lib/generated/prisma/client"
import { pendingContractDivisionVisibleWhere } from "@/lib/actions/contracts-vendor-auth"
import { facilityVisiblePendingContractWhere } from "@/lib/contracts/pending-facility-visibility"
import { insensitiveContains } from "@/lib/db/insensitive-equals"
import { pendingContractStatusConfig } from "@/lib/constants"

export const PENDING_SUBMISSION_SEARCH_LIMIT = 5

export const PENDING_SUBMISSION_SEARCH_SELECT = {
  id: true,
  contractName: true,
  contractNumber: true,
  status: true,
  vendorName: true,
  facilityName: true,
} satisfies Prisma.PendingContractSelect

export type PendingSubmissionSearchRow = Prisma.PendingContractGetPayload<{
  select: typeof PENDING_SUBMISSION_SEARCH_SELECT
}>

export const PENDING_SUBMISSION_NOT_APPROVED: Prisma.PendingContractWhereInput = {
  AND: [{ approvedContractId: null }, { status: { not: "approved" } }],
}

export function searchFacilityPendingSubmissions(
  facilityId: string,
  term: string,
): Promise<PendingSubmissionSearchRow[]> {
  const search = insensitiveContains(term)
  return prisma.pendingContract.findMany({
    where: {
      AND: [
        facilityVisiblePendingContractWhere(facilityId),
        PENDING_SUBMISSION_NOT_APPROVED,
        {
          OR: [
            { contractName: search },
            { contractNumber: search },
            { vendorName: search },
          ],
        },
      ],
    },
    select: PENDING_SUBMISSION_SEARCH_SELECT,
    take: PENDING_SUBMISSION_SEARCH_LIMIT,
    orderBy: { submittedAt: "desc" },
  })
}

export function searchVendorPendingSubmissions(
  vendorId: string,
  divisionIds: string[] | undefined,
  term: string,
): Promise<PendingSubmissionSearchRow[]> {
  const search = insensitiveContains(term)
  return prisma.pendingContract.findMany({
    where: {
      AND: [
        { vendorId },
        pendingContractDivisionVisibleWhere(divisionIds),
        PENDING_SUBMISSION_NOT_APPROVED,
        {
          OR: [
            { contractName: search },
            { contractNumber: search },
            { facilityName: search },
          ],
        },
      ],
    },
    select: PENDING_SUBMISSION_SEARCH_SELECT,
    take: PENDING_SUBMISSION_SEARCH_LIMIT,
    orderBy: { submittedAt: "desc" },
  })
}

export function pendingSubmissionSearchDescription(
  row: PendingSubmissionSearchRow,
  portal: "facility" | "vendor",
): string {
  const counterparty = portal === "vendor" ? row.facilityName : row.vendorName
  const statusLabel = pendingContractStatusConfig[row.status]?.label ?? row.status
  return [counterparty, row.contractNumber, statusLabel]
    .filter((part): part is string => Boolean(part))
    .join(" · ")
}

export function pendingSubmissionSearchHref(
  id: string,
  portal: "facility" | "vendor",
): string {
  return portal === "vendor" ? `/vendor/contracts/pending/${id}/edit` : "/dashboard/contracts"
}
