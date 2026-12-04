"use client"

import { useQuery, useQueryClient } from "@tanstack/react-query"
import { queryKeys } from "@/lib/query-keys"
import { useToastMutation } from "@/hooks/use-toast-mutation"
import {
  saveDividendProposal,
  deleteDividendProposal,
} from "@/lib/actions/dividend-proposals"
import { deletePayorVolumeDataset } from "@/lib/actions/payor-volume"
import { deleteProformaStatement } from "@/lib/actions/proforma-statements"
import { vendorProspectiveQueries } from "@/hooks/vendor-prospective-queries"
import {
  linkDcfProposalToContract,
  unlinkDcfProposalFromContract,
} from "@/lib/actions/contract-dcf-links"
import {
  saveMedicareRateOverrides,
  removeMedicareRateOverride,
  resetMedicareRateOverrides,
} from "@/lib/actions/medicare-rate-overrides"

export function useDividendProposals(vendorId: string) {
  return useQuery(vendorProspectiveQueries.dividendProposals(vendorId))
}

export function usePayorVolumeDatasets(vendorId: string) {
  return useQuery(vendorProspectiveQueries.payorVolumeDatasets(vendorId))
}

export function useProformaStatements(vendorId: string) {
  return useQuery(vendorProspectiveQueries.proformaStatements(vendorId))
}

export function useMedicareRateSets(vendorId: string) {
  return useQuery(vendorProspectiveQueries.medicareRateSets(vendorId))
}

export function useSaveDividendProposal() {
  return useToastMutation(saveDividendProposal, {
    invalidate: [queryKeys.prospective.all],
    success: (p) => `Saved “${p.name}”`,
    error: "Failed to save the proposal",
  })
}

export function useDeleteDividendProposal() {
  return useToastMutation(deleteDividendProposal, {
    invalidate: [queryKeys.prospective.all],
    success: "Proposal deleted",
    error: "Failed to delete the proposal",
  })
}

export function useDeletePayorVolumeDataset() {
  return useToastMutation(deletePayorVolumeDataset, {
    invalidate: [queryKeys.prospective.all],
    success: "Payor volume dataset deleted",
    error: "Failed to delete the payor volume dataset",
  })
}

export function useDeleteProformaStatement() {
  return useToastMutation(deleteProformaStatement, {
    invalidate: [queryKeys.prospective.all],
    success: "P&L statement deleted",
    error: "Failed to delete the P&L statement",
  })
}

export function useMedicareRateOverrides(vendorId: string) {
  return useQuery(vendorProspectiveQueries.medicareRateOverrides(vendorId))
}

export function useSaveMedicareRateOverrides() {
  return useToastMutation(saveMedicareRateOverrides, {
    invalidate: [queryKeys.prospective.all],
    success: (r) =>
      `Saved ${r.saved} authoritative rate${r.saved === 1 ? "" : "s"}`,
    error: "Failed to save the Medicare rate changes",
  })
}

export function useRemoveMedicareRateOverride() {
  return useToastMutation(removeMedicareRateOverride, {
    invalidate: [queryKeys.prospective.all],
    success: "Reverted to the underlying rate",
    error: "Failed to revert the Medicare rate",
  })
}

export function useResetMedicareRateOverrides() {
  return useToastMutation(resetMedicareRateOverrides, {
    invalidate: [queryKeys.prospective.all],
    success: (r) =>
      r.removed === 0
        ? "Nothing to reset"
        : `Reset ${r.removed} rate${r.removed === 1 ? "" : "s"} to defaults`,
    error: "Failed to reset the Medicare rates",
  })
}

export function useLinkDcfProposal() {
  const qc = useQueryClient()
  return useToastMutation(linkDcfProposalToContract, {
    invalidate: [queryKeys.prospective.all],
    success: "Proposal linked to this contract",
    error: "Failed to link the proposal",
    onSuccess: (_d, args) => {
      qc.invalidateQueries({
        queryKey: queryKeys.contracts.dcfBundle(args.contractId),
      })
    },
  })
}

export function useUnlinkDcfProposal() {
  const qc = useQueryClient()
  return useToastMutation(unlinkDcfProposalFromContract, {
    invalidate: [queryKeys.prospective.all],
    success: "Proposal unlinked",
    error: "Failed to unlink the proposal",
    onSuccess: (_d, args) => {
      qc.invalidateQueries({
        queryKey: queryKeys.contracts.dcfBundle(args.contractId),
      })
    },
  })
}
