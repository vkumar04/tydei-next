"use client"

import { keyedBy } from "@/lib/utils/keyed-list"
import Link from "next/link"
import { Calculator, ChevronRight, Target } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { TierTrack } from "@/components/shared/stats/tier-track"
import { formatCurrency } from "@/lib/formatting"
import type { RebateOpportunity } from "@/lib/actions/rebate-optimizer"
import {
  noPayableStepReason,
  opportunityStepKind,
  tierDipNote,
  opportunityTierRateLabel,
} from "@/lib/rebate-optimizer/what-if"
import {
  formatThresholdGap,
  formatThresholdMetric,
  thresholdNoteSentence,
} from "@/lib/contracts/threshold-metric-display"

export interface ContractsTierProgressProps {
  contracts: RebateOpportunity[]
  onOpenCalculator: (opp: RebateOpportunity) => void
}

export function ContractsTierProgress({
  contracts,
  onOpenCalculator,
}: ContractsTierProgressProps) {
  if (contracts.length === 0) {
    return (
      <p className="text-center text-muted-foreground py-8">
        No rebate opportunities found.
      </p>
    )
  }

  return (
    <div className="space-y-6">
      {keyedBy(contracts, (c) => c.contractId).map(({ key, item: contract }) => {
        const progressToNext = contract.percentToNextTier
        const stepKind = opportunityStepKind(contract)
        const atTopTier = stepKind === "at_top_tier"
        const note = contract.thresholdNote
        const gapText = formatThresholdGap(contract.thresholdUnit, contract.spendGap)
        const urgency =
          contract.percentToNextTier >= 70
            ? "quick"
            : contract.percentToNextTier >= 40
              ? "moderate"
              : "long"

        return (
          <div
            key={key}
            className="p-4 rounded-lg border bg-card"
          >
            <div className="flex items-start justify-between mb-4">
              <div>
                <div className="flex items-center gap-2">
                  <h4 className="font-semibold">{contract.contractName}</h4>
                  <Badge variant="outline">
                    {atTopTier
                      ? `Tier ${contract.currentTier} · top tier`
                      : `Tier ${contract.currentTier} → ${contract.nextTier}`}
                  </Badge>
                </div>
                <p className="text-sm text-muted-foreground">
                  {contract.vendorName}
                </p>
              </div>
              <div className="text-right">
                <p className="text-xs text-muted-foreground">
                  Current Rebate
                </p>
                <p className="text-lg font-semibold tabular-nums">
                  {opportunityTierRateLabel(
                    contract.currentRebatePercent,
                    contract.currentTierFixedAmount,
                  )}
                </p>
              </div>
            </div>

            <div className="space-y-3">
              <div className="flex items-center justify-between text-sm">
                <span>
                  Current {contract.thresholdMetricName}:{" "}
                  <span className="font-medium tabular-nums">
                    {formatThresholdMetric(
                      contract.thresholdUnit,
                      contract.currentMetricValue,
                    )}
                  </span>
                </span>
                {atTopTier ? (
                  <span className="text-muted-foreground">Top tier reached</span>
                ) : (
                  <span className="text-muted-foreground tabular-nums">
                    Next tier:{" "}
                    {note
                      ? `Tier ${contract.nextTier}`
                      : formatThresholdMetric(
                          contract.thresholdUnit,
                          contract.nextTierThreshold,
                        )}{" "}
                    (
                    {opportunityTierRateLabel(
                      contract.nextRebatePercent,
                      contract.nextTierFixedAmount,
                    )}
                    )
                  </span>
                )}
              </div>

              {!note && (
                <TierTrack
                  percent={atTopTier ? 100 : progressToNext}
                  label={
                    atTopTier
                      ? "Top tier reached"
                      : `Progress to Tier ${contract.nextTier}`
                  }
                />
              )}

              {atTopTier && (
                <p className="text-sm text-muted-foreground">
                  Top tier reached · no higher tier on this term.
                </p>
              )}
              {!atTopTier && note && (
                <div className="mt-4 p-3 rounded-lg border bg-muted/40">
                  <p className="text-sm text-muted-foreground">
                    {thresholdNoteSentence(note)}
                  </p>
                </div>
              )}

              {!note && stepKind === "no_payable_step" && (
                <div className="mt-4 p-3 rounded-lg border bg-muted/40">
                  <p className="text-sm font-medium">
                    {gapText} more to reach Tier{" "}
                    {contract.nextTier} · no additional rebate projected
                  </p>
                  <p className="text-sm text-muted-foreground mt-1">
                    {noPayableStepReason(contract.whatIf)}
                  </p>
                </div>
              )}
              {!note && stepKind === "payable_step" && (
                <div className="mt-4 p-3 rounded-lg border bg-muted/40">
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2 min-w-0">
                      <Target className="h-4 w-4 flex-shrink-0 text-muted-foreground" />
                      <span className="text-sm font-medium truncate">
                        {gapText} more to unlock{" "}
                        {opportunityTierRateLabel(
                          contract.nextRebatePercent,
                          contract.nextTierFixedAmount,
                        )}{" "}
                        rebate
                      </span>
                    </div>
                    <Badge
                      variant="secondary"
                      className={
                        urgency === "quick"
                          ? "bg-emerald-100 text-emerald-900 dark:bg-emerald-900/40 dark:text-emerald-100"
                          : urgency === "moderate"
                            ? "bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-100"
                            : ""
                      }
                    >
                      {urgency === "quick"
                        ? "Quick Win"
                        : urgency === "moderate"
                          ? "Moderate"
                          : "Long Term"}
                    </Badge>
                  </div>
                  <p className="text-sm text-muted-foreground mt-1">
                    Potential additional rebate:{" "}
                    <span className="font-medium text-foreground tabular-nums">
                      {formatCurrency(contract.projectedAdditionalRebate)}
                    </span>
                  </p>
                  {contract.dip && (
                    <p className="text-sm text-amber-700 dark:text-amber-400 mt-1">
                      {tierDipNote(contract.dip, contract.nextTier, contract.nextTierThreshold)}
                    </p>
                  )}
                </div>
              )}
            </div>

            <div className="flex items-center justify-end gap-2 mt-4">
              <Button
                variant="outline"
                size="sm"
                onClick={() => onOpenCalculator(contract)}
              >
                <Calculator className="mr-2 h-4 w-4" />
                Calculate
              </Button>
              <Button size="sm" asChild>
                <Link href={`/dashboard/contracts/${contract.contractId}`}>
                  View Contract
                  <ChevronRight className="ml-1 h-4 w-4" />
                </Link>
              </Button>
            </div>
          </div>
        )
      })}
    </div>
  )
}
