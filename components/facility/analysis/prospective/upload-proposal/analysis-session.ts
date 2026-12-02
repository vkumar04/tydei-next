import { useLayoutEffect, useMemo, useRef } from "react"
import type { PricingFileAnalysis } from "@/lib/prospective-analysis/pricing-file-analysis"
import type { ScoredProposal } from "../types"

export interface AnalysisSessionRefs {
  resetGenRef: { current: number }
  selectedVendorIdRef: { current: string | null }
  lookbackRequestedVendorRef: { current: string | null }
  pricingAnalysisRef: { current: PricingFileAnalysis | null }
  lastScoredRef: { current: ScoredProposal | null }
  onProposalScoredRef: { current: (proposal: ScoredProposal) => void }
  lastPricingJoinVendorRef: { current: string | null }
  bumpResetGeneration: () => void
}

export function useAnalysisSessionRefs({
  selectedVendorId,
  lastScored,
  onProposalScored,
}: {
  selectedVendorId: string | null
  lastScored: ScoredProposal | null
  onProposalScored: (proposal: ScoredProposal) => void
}): AnalysisSessionRefs {
  const selectedVendorIdRef = useRef(selectedVendorId)

  const resetGenRef = useRef(0)

  const lookbackRequestedVendorRef = useRef<string | null>(null)

  const pricingAnalysisRef = useRef<PricingFileAnalysis | null>(null)
  const lastScoredRef = useRef(lastScored)
  const onProposalScoredRef = useRef(onProposalScored)
  useLayoutEffect(() => {
    selectedVendorIdRef.current = selectedVendorId
    lastScoredRef.current = lastScored
    onProposalScoredRef.current = onProposalScored
  })

  const lastPricingJoinVendorRef = useRef<string | null>(null)

  return useMemo(
    () => ({
      resetGenRef,
      selectedVendorIdRef,
      lookbackRequestedVendorRef,
      pricingAnalysisRef,
      lastScoredRef,
      onProposalScoredRef,
      lastPricingJoinVendorRef,
      bumpResetGeneration: () => {
        resetGenRef.current += 1
      },
    }),
    [
      resetGenRef,
      selectedVendorIdRef,
      lookbackRequestedVendorRef,
      pricingAnalysisRef,
      lastScoredRef,
      onProposalScoredRef,
      lastPricingJoinVendorRef,
    ],
  )
}
