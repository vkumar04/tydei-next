import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { StatCard } from "@/components/shared/stats/stat-card"
import { formatCalendarDate, formatCurrency } from "@/lib/formatting"
import type { OpenPeriodTierProgress } from "@/lib/contracts/open-period-tier-progress"

export function TierProgressProjectionCard({
  progress,
}: {
  progress: OpenPeriodTierProgress
}) {
  if (progress.nextTierNumber === null) return null
  return (
    <Card>
      <CardHeader>
        <CardTitle>Tier Progress Projection</CardTitle>
        <CardDescription>
          Open period {formatCalendarDate(progress.periodStart)} –{" "}
          {formatCalendarDate(progress.periodEnd)} · matched spend so far ·
          projected, not yet earned
        </CardDescription>
      </CardHeader>
      <CardContent>
        <div className="grid gap-3 md:grid-cols-4">
          <StatCard
            variant="muted"
            label="Open-period Spend"
            value={formatCurrency(progress.tierSpend)}
          />
          <StatCard
            variant="muted"
            label="Next Tier"
            value={`Tier ${progress.nextTierNumber}`}
          />
          <StatCard
            variant="muted"
            label="Spend Needed"
            value={formatCurrency(progress.spendGap)}
          />
          <StatCard
            variant="muted"
            label="Projected Additional Rebate"
            value={formatCurrency(progress.additional)}
            accent="text-green-600 dark:text-green-400"
          />
        </div>
        {progress.reachUnjudgeableReason === "data_stale" ? (
          <p className="mt-3 text-sm text-muted-foreground">
            Waiting for recent purchase data to project Tier{" "}
            {progress.nextTierNumber}
            {progress.latestSpendDate
              ? ` — latest matched purchase ${formatCalendarDate(progress.latestSpendDate)}`
              : " — no matched purchases yet this period"}
          </p>
        ) : !progress.reachJudgeable ? (
          <p className="mt-3 text-sm text-muted-foreground">
            Too early in the open period to project Tier{" "}
            {progress.nextTierNumber} — {Math.floor(progress.daysElapsed)} of{" "}
            {Math.round(progress.periodDays)} days elapsed
          </p>
        ) : progress.monthlySpendRate > 0 ? (
          <p className="mt-3 text-sm text-muted-foreground">
            At the open period&apos;s monthly rate of{" "}
            {formatCurrency(progress.monthlySpendRate)}, Tier{" "}
            {progress.nextTierNumber}{" "}
            {progress.reachableThisPeriod && progress.monthsToNextTier !== null
              ? `is reached in ${progress.monthsToNextTier.toFixed(1)} months`
              : "is not reachable this period at the current rate"}
          </p>
        ) : null}
      </CardContent>
    </Card>
  )
}
