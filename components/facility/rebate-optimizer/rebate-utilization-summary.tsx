"use client"

import { useMemo } from "react"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Progress } from "@/components/ui/progress"
import { Badge } from "@/components/ui/badge"
import { formatCurrency } from "@/lib/formatting"
import type { RebateOpportunity } from "@/lib/actions/rebate-optimizer"
import {
  nonDollarThresholdNote,
  summarizeRebateUtilization,
} from "@/lib/rebate-optimizer/what-if"

export function RebateUtilizationSummary({
  opportunities,
  scopeLabel,
}: {
  opportunities: RebateOpportunity[]
  scopeLabel: string
}) {
  const summary = useMemo(() => summarizeRebateUtilization(opportunities), [opportunities])
  const spendNote = nonDollarThresholdNote(summary.nonDollarThresholdCount)

  const utilTone =
    summary.utilizationPct >= 80
      ? "text-emerald-600 dark:text-emerald-400"
      : summary.utilizationPct >= 60
        ? "text-yellow-600 dark:text-yellow-400"
        : "text-red-600 dark:text-red-400"

  const utilBar =
    summary.utilizationPct >= 80
      ? "[&>div]:bg-emerald-500"
      : summary.utilizationPct >= 60
        ? "[&>div]:bg-yellow-500"
        : "[&>div]:bg-red-500"

  if (opportunities.length === 0) return null

  return (
    <Card>
      <CardHeader>
        <div className="flex items-center justify-between">
          <div>
            <CardTitle className="text-base">Rebate Utilization</CardTitle>
            <p className="text-xs text-muted-foreground">{scopeLabel}</p>
          </div>
          <Badge
            className={
              summary.utilizationPct >= 80
                ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-0"
                : summary.utilizationPct >= 60
                  ? "bg-yellow-500/15 text-yellow-600 dark:text-yellow-400 border-0"
                  : "bg-red-500/15 text-red-600 dark:text-red-400 border-0"
            }
          >
            {summary.utilizationPct.toFixed(1)}%
          </Badge>
        </div>
      </CardHeader>
      <CardContent>
        <div className="space-y-4">
          <div>
            <div className="mb-1 flex items-baseline justify-between">
              <span className={`text-3xl font-bold ${utilTone}`}>
                {summary.utilizationPct.toFixed(0)}%
              </span>
              <span className="text-xs text-muted-foreground">
                of top-tier ceiling captured
              </span>
            </div>
            <Progress value={summary.utilizationPct} className={utilBar} />
          </div>
          <div className="grid gap-4 sm:grid-cols-3 pt-2">
            <div>
              <p className="text-xs text-muted-foreground">At current tiers</p>
              <p className="text-lg font-semibold">
                {formatCurrency(summary.actualRebate)}
              </p>
              <p className="text-xs text-muted-foreground">
                every tiered term, market-share and compliance included
              </p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Top-tier ceiling</p>
              <p className="text-lg font-semibold">
                {formatCurrency(summary.maxPossibleRebate)}
              </p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Missed rebate</p>
              <p className="text-lg font-semibold text-red-600 dark:text-red-400">
                {formatCurrency(summary.missedRebate)}
              </p>
            </div>
          </div>
          <p className="text-xs text-muted-foreground">
            Additional spend to reach every spend-tiered contract&apos;s top tier:{" "}
            <span className="font-medium text-foreground">
              {formatCurrency(summary.spendToReachCeiling)}
            </span>
            .{spendNote ? ` ${spendNote}` : ""}
          </p>
        </div>
      </CardContent>
    </Card>
  )
}
