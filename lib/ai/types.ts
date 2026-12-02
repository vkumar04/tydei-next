export interface AiAdvisoryProposal<TSuggestion = unknown> {
  id: string
  kind:
    | "vendor_dedup"
    | "item_dedup"
    | "column_mapping"
    | "division_inference"
    | "match_status_explainer"
    | "contract_change"
  title: string
  reasoning: string
  confidence: number
  suggestion: TSuggestion
  alternatives?: TSuggestion[]
  generatedAt: Date
}

export type AiReviewPanelState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; proposals: AiAdvisoryProposal[] }
