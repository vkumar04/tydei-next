"use client"

import { clientErrorMessage } from "@/lib/action-result"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { queryKeys } from "@/lib/query-keys"
import { useToastMutation } from "@/hooks/use-toast-mutation"
import {
  createPendingContract,
  withdrawPendingContract,
  deletePendingContract,
  approvePendingContract,
  rejectPendingContract,
  requestRevision,
  submitPendingContractDraft,
} from "@/lib/actions/pending-contracts"
import { toast } from "sonner"
import { warnRecomputeFailures } from "@/hooks/recompute-failures-toast"
import { renewalsQueries } from "@/hooks/vendor-renewals-queries"
import { contractQueries } from "@/hooks/contracts-queries"
import { postImportJson } from "@/lib/api/post-import"
import type {
  CreatePendingContractInput,
  DraftPendingContractInput,
} from "@/lib/validators/pending-contracts"

export const VENDOR_SUBMISSION_TOTALS_KEYS = [
  queryKeys.vendorContracts.all,
  queryKeys.vendorDashboard.all,
] as const

export function useVendorPendingContracts(vendorId: string) {
  return useQuery(renewalsQueries.vendorPendingContracts(vendorId))
}

export type PendingContractSubmitResult =
  | { status: "fulfilled"; value: Awaited<ReturnType<typeof createPendingContract>> }
  | { status: "rejected"; reason: string }

export function useCreatePendingContract() {
  return useToastMutation(
    (input: {
      submission: CreatePendingContractInput
      targets: { facilityId?: string; facilityName?: string }[]
    }) =>
      postImportJson<{ results: PendingContractSubmitResult[] }>(
        "/api/import-pending-contract",
        input,
      ),
    {
      invalidate: [
        queryKeys.pendingContracts.all,
        queryKeys.contracts.all,
        ...VENDOR_SUBMISSION_TOTALS_KEYS,
      ],
      error: "Contract submission failed",
    },
  )
}

export function useSavePendingContractDraft() {
  return useToastMutation(
    (submission: DraftPendingContractInput) =>
      postImportJson<{ draft: { id: string; status: "draft" } }>(
        "/api/import-pending-contract",
        { draft: true, submission },
      ),
    {
      invalidate: [queryKeys.pendingContracts.all, ...VENDOR_SUBMISSION_TOTALS_KEYS],
      success: "Draft saved. Continue editing it from Pending Submissions.",
      error: "The draft could not be saved",
    },
  )
}

export function useSubmitPendingContractDraft() {
  return useToastMutation(submitPendingContractDraft, {
    invalidate: [
      queryKeys.pendingContracts.all,
      queryKeys.contracts.all,
      ...VENDOR_SUBMISSION_TOTALS_KEYS,
    ],
    success: (result) =>
      result.data.status === "approved"
        ? "Contract created and activated"
        : "Draft submitted for review",
    onSuccess: (result) => {
      if ("refreshIncomplete" in result.data && result.data.refreshIncomplete) {
        toast.warning(
          "The contract was activated, but the facility's rebate figures could not be refreshed. The facility can recompute them.",
          { duration: 12_000 },
        )
      }
    },
    error: "The draft could not be submitted",
  })
}

export function useWithdrawPendingContract() {
  return useToastMutation(withdrawPendingContract, {
    invalidate: [queryKeys.pendingContracts.all, ...VENDOR_SUBMISSION_TOTALS_KEYS],
    success: "Contract withdrawn",
    error: "Failed to withdraw",
  })
}

export function useDeletePendingContract() {
  return useToastMutation(deletePendingContract, {
    invalidate: [queryKeys.pendingContracts.all, ...VENDOR_SUBMISSION_TOTALS_KEYS],
    success: "Submission deleted",
    error: "Failed to delete",
  })
}

export function useFacilityPendingContracts(facilityId: string) {
  return useQuery(contractQueries.facilityPending(facilityId))
}

function invalidateAllContractDownstream(qc: ReturnType<typeof useQueryClient>) {
  return Promise.all([
    qc.invalidateQueries({ queryKey: queryKeys.pendingContracts.all }),
    qc.invalidateQueries({ queryKey: queryKeys.contracts.all }),
    qc.invalidateQueries({ queryKey: queryKeys.alerts.all }),
    qc.invalidateQueries({ queryKey: queryKeys.purchaseOrders.all }),
    qc.invalidateQueries({ queryKey: queryKeys.cogRecords.all }),
    qc.invalidateQueries({ queryKey: queryKeys.categories.all }),
  ])
}

export async function showReviewRefusal(
  qc: Pick<ReturnType<typeof useQueryClient>, "invalidateQueries">,
  message: string,
): Promise<void> {
  toast.error(message, { duration: 12_000 })
  await qc.invalidateQueries({ queryKey: queryKeys.pendingContracts.all })
}

export function useApprovePendingContract() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({
      id,
      reviewedBy,
      submittedAt,
    }: {
      id: string
      reviewedBy: string
      submittedAt: string
    }) => approvePendingContract(id, reviewedBy, submittedAt),
    onSuccess: async (result) => {
      if (!result.ok) {
        await showReviewRefusal(qc, result.error)
        return
      }
      await invalidateAllContractDownstream(qc)
      toast.success("Contract approved")
      warnRecomputeFailures("Contract approval", result.data)
    },
    onError: (e) => toast.error(clientErrorMessage(e, "Failed to approve")),
  })
}

export function useRejectPendingContract() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({
      id,
      reviewedBy,
      notes,
      submittedAt,
    }: {
      id: string
      reviewedBy: string
      notes: string
      submittedAt: string
    }) => rejectPendingContract(id, reviewedBy, notes, submittedAt),
    onSuccess: async (result) => {
      if (!result.ok) {
        await showReviewRefusal(qc, result.error)
        return
      }
      await qc.invalidateQueries({ queryKey: queryKeys.pendingContracts.all })
      toast.success("Contract rejected")
    },
    onError: (e) => toast.error(clientErrorMessage(e, "Failed to reject")),
  })
}

export function useRequestRevision() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({
      id,
      reviewedBy,
      notes,
      submittedAt,
    }: {
      id: string
      reviewedBy: string
      notes: string
      submittedAt: string
    }) => requestRevision(id, reviewedBy, notes, submittedAt),
    onSuccess: async (result) => {
      if (!result.ok) {
        await showReviewRefusal(qc, result.error)
        return
      }
      await qc.invalidateQueries({ queryKey: queryKeys.pendingContracts.all })
      toast.success("Revision requested")
    },
    onError: (e) => toast.error(clientErrorMessage(e, "Failed to request revision")),
  })
}
