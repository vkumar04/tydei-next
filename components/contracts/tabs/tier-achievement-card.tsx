"use client"

import { useQuery } from "@tanstack/react-query"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Skeleton } from "@/components/ui/skeleton"
import { getAccrualTimeline } from "@/lib/actions/contracts/accrual"
import { formatCalendarDate, formatCurrency } from "@/lib/formatting"
import { queryKeys } from "@/lib/query-keys"

const CADENCE: Record<string, string> = {
  monthly: "every month",
  quarterly: "every quarter",
  semi_annual: "every six months",
  annual: "once a year",
  lifetime: "over the whole contract",
}

export function tierPeriodLabel(period: { tierAchieved: number; open: boolean }): string {
  const tier = period.tierAchieved > 0 ? `Tier ${period.tierAchieved}` : "Below first tier"
  return period.open ? `${tier} so far` : tier
}

export function TierAchievementCard({
  contractId,
  termId,
  evaluationPeriod,
  carveOutNotice = false,
  fetcher = getAccrualTimeline,
  contractTaggedOnly = false,
}: {
  contractId: string
  termId: string | null
  evaluationPeriod?: string | null
  carveOutNotice?: boolean
  fetcher?: (contractId: string) => ReturnType<typeof getAccrualTimeline>
  contractTaggedOnly?: boolean
}) {
  const { data, isError } = useQuery({
    queryKey: queryKeys.contracts.accrualTimeline(contractId),
    queryFn: () => fetcher(contractId),
    enabled: termId !== null,
  })
  const periods = data?.tierPeriods.filter((p) => p.termId === termId) ?? []
  const cadence = evaluationPeriod ? CADENCE[evaluationPeriod] : undefined

  return (
    <Card>
      <CardHeader>
        <CardTitle>Tier Achievement</CardTitle>
        {termId && cadence ? (
          <p className="mt-0.5 text-xs text-muted-foreground">
            Tiers are evaluated {cadence}, on{" "}
            {contractTaggedOnly
              ? "contract-tagged purchases this term counts."
              : "the purchases this term counts."}
          </p>
        ) : null}
      </CardHeader>
      <CardContent>
        {carveOutNotice ? (
          <p className="py-6 text-center text-sm text-muted-foreground">
            This is a carve-out contract — rebates come from per-SKU carve-out
            rates, not spend tiers, so there are no tiers to achieve. See the
            &ldquo;Carve-out rebate&rdquo; card on this tab.
          </p>
        ) : isError ? (
          <p className="py-6 text-center text-sm text-muted-foreground">
            Tier history could not be loaded. Refresh the page to try again.
          </p>
        ) : termId && !data ? (
          <Skeleton className="h-24 w-full" />
        ) : periods.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted-foreground">
            No tier periods yet.
          </p>
        ) : (
          <div className="space-y-3">
            {periods.map((p) => (
              <div
                key={p.periodStart}
                className="flex items-center justify-between gap-3 rounded-md border px-3 py-2"
              >
                <div className="text-sm text-muted-foreground">
                  {formatCalendarDate(p.periodStart)} &ndash; {formatCalendarDate(p.periodEnd)}
                  <div className="text-xs tabular-nums">{formatCurrency(p.tierSpend)}</div>
                </div>
                <span className="text-sm font-medium">{tierPeriodLabel(p)}</span>
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  )
}
