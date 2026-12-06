"use client"

import { keyedBy } from "@/lib/utils/keyed-list"
import { ArrowRight } from "lucide-react"
import { Button } from "@/components/ui/button"
import { formatCurrency } from "@/lib/formatting"
import type { RebateOpportunity } from "@/lib/actions/rebate-optimizer"
import {
  formatThresholdGap,
  thresholdNoteSentence,
} from "@/lib/contracts/threshold-metric-display"

export interface OpportunitiesRecommendationsProps {
  opportunities: RebateOpportunity[]
  onOpenCalculator: (opp: RebateOpportunity) => void
  limit?: number
}

export function OpportunitiesRecommendations({
  opportunities,
  onOpenCalculator,
  limit = 5,
}: OpportunitiesRecommendationsProps) {
  const top = opportunities.slice(0, limit)

  if (top.length === 0) {
    return (
      <p className="text-center text-muted-foreground py-8">
        No ranked opportunities available yet.
      </p>
    )
  }

  return (
    <div className="space-y-3">
      {keyedBy(top, (o) => o.contractId).map(({ key, item: opp }, idx) => (
        <div
          key={key}
          className="flex items-start gap-4 p-4 rounded-lg border bg-card"
        >
          <div className="flex h-8 w-8 items-center justify-center rounded-full bg-muted text-sm font-semibold tabular-nums text-muted-foreground">
            {idx + 1}
          </div>
          <div className="flex-1 min-w-0">
            <h4 className="font-medium truncate">
              {opp.vendorName} — {opp.contractName}
            </h4>
            {opp.thresholdNote ? (
              <p className="text-sm text-muted-foreground mt-1">
                Tier {opp.nextTier} adds{" "}
                <span className="font-medium text-foreground tabular-nums">
                  {formatCurrency(opp.projectedAdditionalRebate)}
                </span>{" "}
                in rebates. {thresholdNoteSentence(opp.thresholdNote)}
              </p>
            ) : (
              <p className="text-sm text-muted-foreground mt-1">
                {opp.thresholdUnit === "dollars"
                  ? "Increase spend by"
                  : `Raise ${opp.thresholdMetricName} by`}{" "}
                <span className="font-medium text-foreground tabular-nums">
                  {formatThresholdGap(opp.thresholdUnit, opp.spendGap)}
                </span>{" "}
                to reach Tier {opp.nextTier} and earn an additional{" "}
                <span className="font-medium text-foreground tabular-nums">
                  {formatCurrency(opp.projectedAdditionalRebate)}
                </span>{" "}
                in rebates.
              </p>
            )}
            {!opp.thresholdNote && (
              <p className="text-xs text-muted-foreground mt-2">
                Progress:{" "}
                <span className="font-medium text-foreground tabular-nums">
                  {opp.percentToNextTier.toFixed(0)}%
                </span>
              </p>
            )}
          </div>
          <Button
            variant="outline"
            size="sm"
            onClick={() => onOpenCalculator(opp)}
          >
            Take action
            <ArrowRight className="ml-2 h-4 w-4" />
          </Button>
        </div>
      ))}
    </div>
  )
}
