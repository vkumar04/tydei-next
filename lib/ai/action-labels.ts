import type { AIAction } from "@/lib/ai/config"

export const AI_ACTION_LABELS: Record<AIAction, string> = {
  document_extraction_per_page: "Invoice Extraction (per page)",
  contract_classification: "Contract Classification",
  full_contract_analysis: "Contract Extraction (contract, amendment or payor file)",
  ai_chat_question: "AI Chat Question",
  ai_contract_description: "Contract Description",
  ai_recommendation: "AI Recommendation",
  rebate_calculation: "Rebate Calculation",
  contract_comparison: "Contract Comparison",
  market_share_analysis: "Market Share Analysis",
  report_generation: "Report Generation",
  supply_matching: "Supply Matching",
}

export function aiActionLabel(action: string): string {
  return Object.prototype.hasOwnProperty.call(AI_ACTION_LABELS, action)
    ? AI_ACTION_LABELS[action as AIAction]
    : action
}

export function aiCreditTotalsByAction(
  breakdown: ReadonlyArray<{ action: string; totalCredits: number }> | undefined,
  usage: ReadonlyArray<{ action: string; creditsUsed: number }> | undefined,
): Map<string, number> | null {
  const totals = new Map<string, number>()
  if (breakdown) {
    for (const row of breakdown) {
      totals.set(row.action, (totals.get(row.action) ?? 0) + row.totalCredits)
    }
    return totals
  }
  if (!usage) return null
  for (const rec of usage) {
    totals.set(rec.action, (totals.get(rec.action) ?? 0) + rec.creditsUsed)
  }
  return totals
}
