"use client"

import { useQuery } from "@tanstack/react-query"
import { ArrowDown, ArrowUp, Minus } from "lucide-react"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Skeleton } from "@/components/ui/skeleton"
import { cogQueries } from "@/hooks/cog-queries"
import { formatSignedPercent } from "@/lib/formatting"

const TREND_LABEL: Record<"up" | "down" | "stable", string> = {
  up: "Up",
  down: "Down",
  stable: "Stable",
}

export function formatMonthKey(key: string): string {
  const [year, month] = key.split("-").map(Number)
  if (!year || !month) return key
  return new Date(Date.UTC(year, month - 1, 1)).toLocaleDateString("en-US", {
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  })
}

export function CogSpendTrendCard({ facilityId }: { facilityId: string }) {
  const { data, isLoading } = useQuery(cogQueries.spendTrend(facilityId))

  if (isLoading) {
    return (
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm font-medium">Spend trend</CardTitle>
        </CardHeader>
        <CardContent>
          <Skeleton className="h-16 w-full" />
        </CardContent>
      </Card>
    )
  }
  if (!data || data.monthlySpend.length < 6) return null
  const hasAnySpend = data.monthlySpend.some((m) => m > 0)
  if (!hasAnySpend) return null

  const { trend, changePct, recentAvg, priorAvg } = data
  const Icon = trend === "up" ? ArrowUp : trend === "down" ? ArrowDown : Minus
  const tone =
    trend === "up"
      ? "bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-200"
      : trend === "down"
        ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-100"
        : "bg-slate-100 text-slate-800 dark:bg-slate-800 dark:text-slate-200"
  const fmt = (n: number) =>
    n.toLocaleString("en-US", {
      style: "currency",
      currency: "USD",
      notation: "compact",
      maximumFractionDigits: 1,
    })
  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-sm font-medium">Spend trend</CardTitle>
        <CardDescription>
          Last 3 complete months vs the 3 before. Up means the recent
          average is more than 10% higher, down more than 10% lower; anything
          in between is stable.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
          <div>
            <p className="text-xs text-muted-foreground">Direction</p>
            <Badge variant="secondary" className={`mt-1 text-xs ${tone}`}>
              <Icon className="mr-1 h-3 w-3" />
              {TREND_LABEL[trend]}
            </Badge>
          </div>
          <div>
            <p className="text-xs text-muted-foreground">Change</p>
            <p className="mt-1 text-lg font-semibold tabular-nums">
              {formatSignedPercent(changePct)}
            </p>
          </div>
          <div>
            <p className="text-xs text-muted-foreground">Recent 3-mo avg</p>
            <p className="mt-1 text-sm font-medium tabular-nums">
              {fmt(recentAvg)}
            </p>
          </div>
          <div>
            <p className="text-xs text-muted-foreground">Prior 3-mo avg</p>
            <p className="mt-1 text-sm font-medium tabular-nums">
              {fmt(priorAvg)}
            </p>
          </div>
        </div>
        <div className="rounded-md border bg-muted/40 p-2.5">
          <p className="text-xs text-muted-foreground">
            Computed from {data.recordCount.toLocaleString()} COG records
            across the last 6 complete months.{" "}
            {formatMonthKey(data.excludedPartialMonth)} is still in progress
            and is not included.
          </p>
          <ul className="mt-1.5 grid grid-cols-3 gap-x-3 gap-y-0.5 text-xs sm:grid-cols-6">
            {data.monthlyBreakdown.map((m) => (
              <li key={m.month} className="tabular-nums">
                <span className="text-muted-foreground">
                  {formatMonthKey(m.month)}:
                </span>{" "}
                <span className="font-medium">{fmt(m.spend)}</span>
              </li>
            ))}
          </ul>
        </div>
      </CardContent>
    </Card>
  )
}
