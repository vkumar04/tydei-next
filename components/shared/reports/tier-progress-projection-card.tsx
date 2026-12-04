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
import { tierDipNote } from "@/lib/rebate-optimizer/what-if"

export type TierProgressSpendBasis = "accrual" | "contract"

export const TIER_PROGRESS_SPEND_LABEL: Record<TierProgressSpendBasis, string> = {
  accrual: "spend in the term's scope so far",
  contract: "contract-tagged purchases so far",
}

export function TierProgressProjectionCard({
  progress,
  spendBasis,
}: {
  progress: OpenPeriodTierProgress
  spendBasis: TierProgressSpendBasis
}) {
  if (progress.nextTierNumber === null) return null
  const noPayableStep = progress.stepKind === "no_payable_step"
  return (
    <Card>
      <CardHeader>
        <CardTitle>Tier Progress Projection</CardTitle>
        <CardDescription>
          Open period {formatCalendarDate(progress.periodStart)} –{" "}
          {formatCalendarDate(progress.periodEnd)} · {TIER_PROGRESS_SPEND_LABEL[spendBasis]} ·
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
            value={noPayableStep ? "None projected" : formatCurrency(progress.additional)}
            accent={
              noPayableStep
                ? "text-muted-foreground"
                : "text-green-600 dark:text-green-400"
            }
          />
        </div>
        {progress.dip && progress.nextTierThreshold !== null ? (
          <p className="mt-3 text-sm text-amber-700 dark:text-amber-400">
            {tierDipNote(progress.dip, progress.nextTierNumber, progress.nextTierThreshold)}
          </p>
        ) : null}
        {noPayableStep ? (
          <p className="mt-3 text-sm text-muted-foreground">
            No additional rebate projected for reaching Tier{" "}
            {progress.nextTierNumber}. {progress.noPayableStepReason}
          </p>
        ) : progress.reachUnjudgeableReason === "data_stale" ? (
          <p className="mt-3 text-sm text-muted-foreground">
            Waiting for recent purchase data to project Tier{" "}
            {progress.nextTierNumber}
            {progress.latestFeedDate
              ? ` — the newest purchase data on file is from ${formatCalendarDate(progress.latestFeedDate)}`
              : ""}
          </p>
        ) : !progress.reachJudgeable ? (
          <p className="mt-3 text-sm text-muted-foreground">
            Too early in the open period to project Tier{" "}
            {progress.nextTierNumber} — {Math.floor(progress.daysElapsed)} of{" "}
            {Math.round(progress.periodDays)} days covered by purchase data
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
