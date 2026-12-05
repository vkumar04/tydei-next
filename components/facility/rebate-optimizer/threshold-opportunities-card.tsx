"use client"

import { useQuery } from "@tanstack/react-query"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { Progress } from "@/components/ui/progress"
import { Badge } from "@/components/ui/badge"
import { Skeleton } from "@/components/ui/skeleton"
import { formatCalendarDate, formatCurrency } from "@/lib/formatting"
import { getThresholdOpportunities } from "@/lib/actions/contracts/threshold-optimizer"
import {
  isPercentThreshold,
  NON_PERCENT_THRESHOLD_NOTE,
  THRESHOLD_PROJECTION_LABEL,
} from "@/lib/rebate-optimizer/threshold-opportunities"
import Link from "next/link"
import { queryKeys } from "@/lib/query-keys"

export function ThresholdOpportunitiesCard({ facilityId }: { facilityId: string }) {
  const { data, isLoading } = useQuery({
    queryKey: queryKeys.rebateOptimizer.thresholdOpportunities(facilityId),
    queryFn: () => getThresholdOpportunities(),
  })

  if (isLoading) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Compliance & Market-Share Opportunities</CardTitle>
        </CardHeader>
        <CardContent>
          <Skeleton className="h-32 w-full" />
        </CardContent>
      </Card>
    )
  }
  if (!data || data.length === 0) return null

  return (
    <Card>
      <CardHeader>
        <CardTitle>Compliance & Market-Share Opportunities</CardTitle>
        <CardDescription>
          Threshold-based rebates: how close each contract is to its
          next tier, what the open period has earned so far, and the
          projected annual uplift unlocking that tier would deliver if
          spend lands this period. Sorted by smallest gap first.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {data.map((row) => {
          const atTopTier = row.metricGap == null
          const thresholdIsPercent =
            row.nextTierThreshold == null || isPercentThreshold(row.nextTierThreshold)
          const progressPct =
            row.nextTierThreshold != null && !thresholdIsPercent
              ? 0
              : row.nextTierThreshold != null
              ? Math.min(
                  100,
                  (row.currentMetricValue / row.nextTierThreshold) * 100,
                )
              : 100
          return (
            <div
              key={`${row.contractId}-${row.termId}`}
              className="space-y-2 rounded-md border p-3"
            >
              <div className="flex items-baseline justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <Link
                    href={`/dashboard/contracts/${row.contractId}`}
                    className="font-medium text-primary hover:underline"
                  >
                    {row.vendorName} — {row.contractName}
                  </Link>
                  <p className="truncate text-xs text-muted-foreground">
                    {row.termName} ·{" "}
                    {row.metric === "currentMarketShare"
                      ? "Market share"
                      : "Compliance"}
                    {atTopTier ? " · at top tier" : ""}
                  </p>
                </div>
                <Badge variant={atTopTier ? "default" : "secondary"}>
                  Tier {row.currentTierNumber}
                </Badge>
              </div>
              <Progress value={progressPct} />
              <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1 text-xs tabular-nums">
                <span>
                  Current:{" "}
                  <span className="font-medium">
                    {row.currentMetricValue.toFixed(1)}%
                  </span>
                </span>
                {row.nextTierThreshold != null && !thresholdIsPercent && (
                  <span className="text-amber-700 dark:text-amber-400">
                    Next tier threshold is {formatCurrency(row.nextTierThreshold)}:{" "}
                    {NON_PERCENT_THRESHOLD_NOTE}.
                  </span>
                )}
                {row.nextTierThreshold != null && thresholdIsPercent && (
                  <span>
                    Next tier at:{" "}
                    <span className="font-medium">
                      {row.nextTierThreshold.toFixed(1)}%
                    </span>{" "}
                    <span className="text-muted-foreground">
                      ({row.metricGap!.toFixed(1)}% short)
                    </span>
                  </span>
                )}
                <span className="text-muted-foreground">
                  Now:{" "}
                  <span className="font-medium text-foreground">
                    {formatCurrency(row.currentRebatePerPeriod)}
                  </span>{" "}
                  this period so far
                </span>
                {!thresholdIsPercent ? null : row.nextTierNumber != null && row.projection.judgeable ? (
                  row.projectedAnnualUplift != null && row.projectedAnnualUplift > 0 && (
                    <span className="text-emerald-600">
                      Unlocks:{" "}
                      <span className="font-medium">
                        +{formatCurrency(row.projectedAnnualUplift)}
                      </span>{" "}
                      / year{" "}
                      <span className="text-muted-foreground">
                        (projected, {THRESHOLD_PROJECTION_LABEL})
                      </span>
                    </span>
                  )
                ) : row.nextTierNumber != null && row.projection.unjudgeableReason === "data_stale" ? (
                  <span className="text-muted-foreground">
                    Waiting for recent purchase data to project Tier {row.nextTierNumber}
                    {row.projection.latestFeedDate
                      ? ` — the newest purchase data on file is from ${formatCalendarDate(row.projection.latestFeedDate)}`
                      : " — no purchase data has been imported yet"}
                  </span>
                ) : row.nextTierNumber != null && row.projection.unjudgeableReason === "too_early" ? (
                  <span className="text-muted-foreground">
                    Too early in the open period to project Tier {row.nextTierNumber} —{" "}
                    {Math.floor(row.projection.daysElapsed)} of{" "}
                    {Math.round(row.projection.periodDays)} days covered by purchase data
                  </span>
                ) : null}
              </div>
            </div>
          )
        })}
      </CardContent>
    </Card>
  )
}
