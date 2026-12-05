"use client"

import { ArrowRight, Sparkles, Target, TrendingUp } from "lucide-react"
import { HeroStat } from "@/components/shared/stats/hero-stat"
import { Badge } from "@/components/ui/badge"
import { formatCurrency } from "@/lib/formatting"
import type { RebateOpportunity } from "@/lib/actions/rebate-optimizer"
import {
  formatThresholdGap,
  thresholdNoteSentence,
} from "@/lib/contracts/threshold-metric-display"

export interface RebateOptimizerHeroStats {
  totalProjected: number
  totalPotential: number
  highUrgency: number
  contractCount: number
}

export interface RebateOptimizerHeroProps {
  stats: RebateOptimizerHeroStats
  bestOpportunity: RebateOpportunity | null
  vendorScope?: string | null
}

export function RebateOptimizerHero({
  stats,
  bestOpportunity,
  vendorScope = null,
}: RebateOptimizerHeroProps) {
  const { totalProjected, totalPotential, highUrgency, contractCount } = stats

  const statusLabel =
    highUrgency > 0
      ? `${highUrgency} quick win${highUrgency === 1 ? "" : "s"}`
      : contractCount > 0
        ? "On track"
        : "No data"
  const statusTone =
    highUrgency > 0
      ? "bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-100"
      : contractCount > 0
        ? "bg-emerald-100 text-emerald-900 dark:bg-emerald-900/40 dark:text-emerald-100"
        : "bg-muted text-muted-foreground"

  const headline =
    totalPotential > 0
      ? `Up to ${formatCurrency(totalPotential)} in additional rebates across ${contractCount} ${contractCount === 1 ? "contract" : "contracts"}.`
      : contractCount > 0
        ? `Tracking ${contractCount} tiered rebate contracts.`
        : "No tiered rebate contracts to optimize yet."

  return (
    <section className="rounded-xl border bg-card p-6 shadow-sm sm:p-8">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-xs uppercase tracking-wider text-muted-foreground">
            <TrendingUp className="h-3.5 w-3.5" />
            Rebate Optimizer
            {vendorScope ? <span>· {vendorScope}</span> : null}
          </div>
          <h2 className="text-balance text-xl font-semibold leading-tight sm:text-2xl">
            {headline}
          </h2>
        </div>
        <Badge
          variant="secondary"
          className={`text-sm font-medium ${statusTone}`}
        >
          {statusLabel}
        </Badge>
      </div>

      <div className="mt-8 grid gap-6 border-y py-6 sm:grid-cols-3">
        <HeroStat
          label="Projected this period"
          value={formatCurrency(totalProjected)}
          sublabel="open period on spend in scope so far · not yet earned"
        />
        <HeroStat
          label="Potential Additional"
          value={formatCurrency(totalPotential)}
          sublabel="if all next tiers reached"
          tone={totalPotential > 0 ? "positive" : "muted"}
        />
        <HeroStat
          label="Close to Next Tier"
          value={highUrgency.toString()}
          sublabel={
            highUrgency > 0
              ? `contract${highUrgency === 1 ? "" : "s"} past 70% progress`
              : "no contracts near threshold"
          }
          tone={highUrgency > 0 ? "positive" : "muted"}
        />
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <ul className="space-y-2">
          <li className="flex items-start gap-2.5 text-sm leading-relaxed">
            <Target className="mt-0.5 h-4 w-4 flex-shrink-0 text-muted-foreground" />
            <span>
              Use the <strong>Scenarios</strong> tab to model what-if spend
              increases and compare outcomes before committing.
            </span>
          </li>
          <li className="flex items-start gap-2.5 text-sm leading-relaxed">
            <Sparkles className="mt-0.5 h-4 w-4 flex-shrink-0 text-muted-foreground" />
            <span>
              The <strong>Contracts</strong> tab shows per-contract tier
              progress; quick-win contracts are within reach of their next
              threshold.
            </span>
          </li>
        </ul>

        <div className="rounded-lg border bg-muted/40 p-4">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            <ArrowRight className="h-3.5 w-3.5" />
            Best opportunity
          </div>
          {bestOpportunity ? (
            (() => {
              const spend = bestOpportunity.spendGap
              const upside = bestOpportunity.projectedAdditionalRebate
              const roi = spend > 0 ? (upside / spend) * 100 : 0
              const urgency: "high" | "medium" | "low" =
                bestOpportunity.thresholdUnit !== "dollars" ||
                bestOpportunity.thresholdNote
                  ? "low"
                  : spend < 100_000
                  ? "high"
                  : spend < 250_000
                    ? "medium"
                    : "low"
              return (
                <>
                  <div className="flex items-center justify-between gap-2">
                    <p
                      className="mt-1 truncate text-sm font-semibold"
                      title={bestOpportunity.contractName}
                    >
                      {bestOpportunity.contractName}
                    </p>
                    {urgency === "high" && (
                      <Badge
                        variant="secondary"
                        className="bg-red-100 text-red-900 dark:bg-red-900/40 dark:text-red-100"
                      >
                        Act now
                      </Badge>
                    )}
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {bestOpportunity.vendorName}
                  </p>
                  <p className="mt-3 text-sm leading-relaxed">
                    {bestOpportunity.thresholdNote ? (
                      <>Reach Tier {bestOpportunity.nextTier} →{" "}</>
                    ) : bestOpportunity.thresholdUnit === "dollars" ? (
                      <>
                        Spend{" "}
                        <span className="font-semibold tabular-nums text-foreground">
                          {formatCurrency(spend)}
                        </span>{" "}
                        more →{" "}
                      </>
                    ) : (
                      <>
                        Raise {bestOpportunity.thresholdMetricName}{" "}
                        <span className="font-semibold tabular-nums text-foreground">
                          {formatThresholdGap(bestOpportunity.thresholdUnit, spend)}
                        </span>{" "}
                        →{" "}
                      </>
                    )}
                    <span className="font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
                      {formatCurrency(upside)}
                    </span>{" "}
                    <span className="text-muted-foreground">
                      rebate at Tier {bestOpportunity.nextTier}
                    </span>
                  </p>
                  {bestOpportunity.thresholdNote ? (
                    <p className="mt-1 text-xs text-muted-foreground">
                      {thresholdNoteSentence(bestOpportunity.thresholdNote)}
                    </p>
                  ) : bestOpportunity.thresholdUnit === "dollars" ? (
                    <p className="mt-1 text-xs text-muted-foreground">
                      ROI{" "}
                      <span className="font-semibold tabular-nums">
                        {roi.toFixed(1)}%
                      </span>
                    </p>
                  ) : null}
                </>
              )
            })()
          ) : (
            <p className="mt-2 text-sm text-muted-foreground">
              No standout opportunity right now.
            </p>
          )}
        </div>
      </div>
    </section>
  )
}
