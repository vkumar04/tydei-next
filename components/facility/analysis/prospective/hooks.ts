"use client"

import { clientErrorMessage } from "@/lib/action-result"
import { useMutation, useQuery } from "@tanstack/react-query"
import { toast } from "sonner"
import {
  analyzeProposal,
  getVendorCOGPatterns,
  analyzeUploadedPDF,
  extractAndAnalyzeUploadedPDFCanonical,
  type AnalyzeProposalInput,
  type AnalyzeProposalResult,
  type SpendPatternAnalysis,
  type ClauseAnalysis,
  type ExtractAndAnalyzeCanonicalInput,
  type ExtractAndAnalyzeCanonicalResult,
} from "@/lib/actions/prospective-analysis"
import { queryKeys } from "@/lib/query-keys"

export function useAnalyzeProspectiveProposal() {
  return useMutation<AnalyzeProposalResult, Error, AnalyzeProposalInput>({
    mutationFn: (input) => analyzeProposal(input),
    onError: (err) => {
      toast.error(clientErrorMessage(err, "Failed to score proposal"))
    },
  })
}

export function useVendorCOGPatterns(vendorId: string | null) {
  return useQuery<SpendPatternAnalysis>({
    queryKey: queryKeys.prospective.vendorCogPatterns(vendorId),
    queryFn: () => {
      if (!vendorId) throw new Error("vendorId required")
      return getVendorCOGPatterns(vendorId)
    },
    enabled: !!vendorId,
    staleTime: 60_000,
  })
}

export function useAnalyzePDFClauses() {
  return useMutation<
    ClauseAnalysis,
    Error,
    { pdfText: string; fileName?: string }
  >({
    mutationFn: (input) => analyzeUploadedPDF(input),
    onError: (err) => {
      toast.error(clientErrorMessage(err, "Failed to analyze PDF clauses"))
    },
  })
}

export function useExtractAndAnalyzeCanonical() {
  return useMutation<
    ExtractAndAnalyzeCanonicalResult,
    Error,
    ExtractAndAnalyzeCanonicalInput
  >({
    mutationFn: (input) => extractAndAnalyzeUploadedPDFCanonical(input),
    onError: (err) => {
      toast.error(clientErrorMessage(err, "Failed to analyze contract clauses"))
    },
  })
}
