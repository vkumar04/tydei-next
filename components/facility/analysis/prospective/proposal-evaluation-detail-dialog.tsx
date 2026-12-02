"use client"

import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { RefreshCw } from "lucide-react"
import { ScoredProposalCard } from "./scored-proposal-card"
import { ProposalVerdictCard } from "./proposal-verdict-card"
import { synthesizeProposalVerdict } from "@/lib/prospective-analysis/proposal-verdict"
import type { ScoredProposal } from "./types"

interface Props {
  proposal: ScoredProposal
  onClose: () => void
  onRerun?: (proposal: ScoredProposal) => void
}

export function ProposalEvaluationDetailDialog({
  proposal,
  onClose,
  onRerun,
}: Props) {
  const verdict = proposal.signals
    ? synthesizeProposalVerdict({
        scoreOverall: proposal.result.scores.overall,
        scoreVerdict: proposal.result.recommendation.verdict,
        pricing: proposal.signals.pricing,
        lookback: proposal.signals.lookback,
        legal: proposal.signals.legal,
      })
    : null

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-3xl max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            {proposal.vendorName} — proposal evaluation
          </DialogTitle>
        </DialogHeader>

        {verdict ? (
          <ProposalVerdictCard
            verdict={verdict}
            vendorName={proposal.vendorName}
          />
        ) : null}
        <ScoredProposalCard proposal={proposal} />

        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Close
          </Button>
          {onRerun && (
            <Button
              onClick={() => {
                onRerun(proposal)
                onClose()
              }}
            >
              <RefreshCw className="mr-2 h-4 w-4" />
              Re-run / edit
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
