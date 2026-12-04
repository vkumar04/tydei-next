import {
  dropUncomputedFigures,
  usdFigures,
  type CommentaryFigure,
} from "@/lib/ai/commentary-figures"
import type {
  RebateInsightAction,
  RebateInsightsInput,
  RebateInsightsResponse,
} from "@/lib/ai/rebate-optimizer-schemas"

export const REBATE_INSIGHT_FALLBACK_TITLE: Record<RebateInsightAction, string> = {
  redirect_spend: "Redirect spend toward a tier",
  accelerate_purchase: "Accelerate planned purchases",
  negotiate_tier: "Negotiate the tier structure",
  log_collection: "Log an outstanding collection",
  review_compliance: "Review compliance",
}

export function rebateInsightComputedFigures(
  input: RebateInsightsInput,
): CommentaryFigure[] {
  return usdFigures([
    ...input.opportunities.flatMap((o) => [
      o.currentSpend,
      o.nextTierThreshold,
      o.additionalRebate,
      o.nextTierThreshold - o.currentSpend,
    ]),
    ...input.alerts.map((a) => a.impactDollars),
    ...input.recentSpend.map((r) => r.last90DaysSpend),
  ])
}

export function sanitizeRebateInsights(
  response: RebateInsightsResponse,
  input: RebateInsightsInput,
): RebateInsightsResponse {
  const computed = rebateInsightComputedFigures(input)
  const clean = (text: string) => dropUncomputedFigures(text, computed)
  return {
    ...response,
    insights: response.insights
      .map((i) => ({
        ...i,
        title: clean(i.title) || REBATE_INSIGHT_FALLBACK_TITLE[i.actionType],
        summary: clean(i.summary),
        rationale: clean(i.rationale),
        impactDollars: null,
      }))
      .filter((i) => i.summary.length > 0 || i.rationale.length > 0)
      .map((i, index) => ({ ...i, rank: index + 1 })),
    observations: response.observations
      ?.map(clean)
      .filter((o) => o.length > 0),
  }
}
