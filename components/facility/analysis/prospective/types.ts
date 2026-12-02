import type {
  AnalyzeProposalInput,
  AnalyzeProposalResult,
  ClauseAnalysis,
  SpendPatternAnalysis,
} from "@/lib/actions/prospective-analysis"
import type { PricingFileAnalysis } from "@/lib/prospective-analysis/pricing-file-analysis"
import type { ProposalVerdictSignals } from "@/lib/prospective-analysis/proposal-verdict"

export type ScoredProposalSource = "upload" | "manual"

export interface ScoredProposal {
  id: string
  vendorName: string
  createdAt: string
  source: ScoredProposalSource
  input: AnalyzeProposalInput
  result: AnalyzeProposalResult
  clauseAnalysis: ClauseAnalysis | null
  signals?: ProposalVerdictSignals | null
}

export interface PricingFileAnalysisRecord {
  id: string
  fileName: string
  vendorName: string | null
  createdAt: string
  analysis: PricingFileAnalysis
}

export function isUnsavedEvaluationId(id: string): boolean {
  return id.startsWith("upl-") || id.startsWith("man-")
}

export type AnalysisPhase = "idle" | "analyzing" | "complete" | "error"

export type ProspectiveTabId =
  | "upload"
  | "manual"
  | "proposals"
  | "pricing"
  | "compare"

export interface VendorOption {
  id: string
  name: string
  displayName: string | null
}

export type { ClauseAnalysis, SpendPatternAnalysis, PricingFileAnalysis }
