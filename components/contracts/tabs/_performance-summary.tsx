"use client"

import { TierAchievementCard } from "@/components/contracts/tabs/tier-achievement-card"
import type { getAccrualTimeline } from "@/lib/actions/contracts/accrual"
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { getContractPeriods } from "@/lib/actions/contract-periods"
import { formatCurrency, formatCalendarDate } from "@/lib/formatting"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Progress } from "@/components/ui/progress"

type PeriodData = Awaited<ReturnType<typeof getContractPeriods>>[number]

export function PerformanceSummary({
  periods,
  totalValue,
  contractId,
  tierTermId,
  evaluationPeriod,
  carveOutNotice = false,
  timelineFetcher,
}: {
  contractId: string
  tierTermId: string | null
  timelineFetcher?: (contractId: string) => ReturnType<typeof getAccrualTimeline>
  periods: PeriodData[]
  totalValue: number
  carveOutNotice?: boolean
  evaluationPeriod?: "monthly" | "quarterly" | "semi_annual" | "annual" | null
}) {
  if (periods.length === 0) {
    return (
      <Card>
        <CardContent className="py-12 text-center text-muted-foreground">
          No performance data available yet. Add contract periods to see
          performance metrics.
        </CardContent>
      </Card>
    )
  }

  const sorted = [...periods].sort(
    (a, b) =>
      new Date(a.periodStart).getTime() - new Date(b.periodStart).getTime(),
  )

  const maxSpend = sorted.reduce(
    (m, p) => Math.max(m, Number(p.totalSpend)),
    0,
  )

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <Card>
        <CardHeader>
          <CardTitle>Spend by Period</CardTitle>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {(() => {
              const cadenceLabel =
                evaluationPeriod === "quarterly"
                  ? "Monthly spend on this contract; tiers evaluate per quarter"
                  : evaluationPeriod === "semi_annual"
                    ? "Monthly spend on this contract; tiers evaluate twice a year"
                    : evaluationPeriod === "annual"
                      ? "Monthly spend on this contract; tiers evaluate annually"
                      : "Monthly spend on this contract"
              return `${cadenceLabel} (last ${sorted.length} ${sorted.length === 1 ? "period" : "periods"}). Bar length is % of total contract value; dollar amount is actual spend this period.`
            })()}
          </p>
        </CardHeader>
        <CardContent>
          <TooltipProvider>
            <div className="space-y-3">
              {sorted.map((p) => {
                const spend = Number(p.totalSpend)
                const pct =
                  totalValue > 0
                    ? Math.min(Math.round((spend / totalValue) * 100), 100)
                    : 0
                const isMax = maxSpend > 0 && spend === maxSpend
                return (
                  <Tooltip key={p.id}>
                    <TooltipTrigger asChild>
                      <div className="cursor-help space-y-1">
                        <div className="flex items-center justify-between text-sm">
                          <span className="text-muted-foreground">
                            {formatCalendarDate(p.periodStart)} &ndash;{" "}
                            {formatCalendarDate(p.periodEnd)}
                          </span>
                          <span className="font-medium">
                            {formatCurrency(spend)}
                          </span>
                        </div>
                        <Progress value={pct} className="h-1.5" />
                      </div>
                    </TooltipTrigger>
                    <TooltipContent className="max-w-[280px] p-3 text-xs">
                      <p className="font-medium">
                        {formatCalendarDate(p.periodStart)} – {formatCalendarDate(p.periodEnd)}
                      </p>
                      <p className="mt-1">
                        Spend on this contract only: {formatCurrency(spend)}
                        {totalValue > 0 && (
                          <>
                            {" "}
                            ({pct}% of contract total{" "}
                            {formatCurrency(totalValue)})
                          </>
                        )}
                      </p>
                      {isMax && sorted.length > 1 && (
                        <p className="mt-1 text-emerald-600">
                          Highest-spend period in view.
                        </p>
                      )}
                    </TooltipContent>
                  </Tooltip>
                )
              })}
            </div>
          </TooltipProvider>
        </CardContent>
      </Card>

      <TierAchievementCard
        contractId={contractId}
        termId={tierTermId}
        evaluationPeriod={evaluationPeriod}
        carveOutNotice={carveOutNotice}
        fetcher={timelineFetcher}
        contractTaggedOnly={timelineFetcher !== undefined}
      />
    </div>
  )
}
