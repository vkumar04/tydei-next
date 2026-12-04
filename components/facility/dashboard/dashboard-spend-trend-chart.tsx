"use client"

import {
  BarChart,
  Bar,
  Cell,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  Legend,
} from "recharts"
import { TrendingUpIcon, TrendingDownIcon, MinusIcon } from "lucide-react"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { chartTooltipStyle } from "@/lib/chart-config"
import { formatCompactCurrency } from "@/lib/formatting"
import type { MonthlyTrendPoint } from "@/lib/reports/monthly-trend"
import type { CompleteMonthSpendTrend } from "@/lib/cog/analytics"

interface DashboardSpendTrendChartProps {
  data: MonthlyTrendPoint[]
  trend: CompleteMonthSpendTrend
}

export const MONTH_TO_DATE_SUFFIX = " (month to date)"

export function formatMonthLabel(ym: string): string {
  const [year, month] = ym.split("-").map((p) => Number(p))
  if (!year || !month) return ym
  const d = new Date(Date.UTC(year, month - 1, 1))
  return d.toLocaleString("en-US", {
    month: "short",
    year: "2-digit",
    timeZone: "UTC",
  })
}

export function spendTrendBasisLabel(trend: CompleteMonthSpendTrend): string {
  const first = (keys: string[]) => (keys[0] ? formatMonthLabel(keys[0]) : "")
  const last = (keys: string[]) =>
    keys.length > 0 ? formatMonthLabel(keys[keys.length - 1]) : ""
  return `${first(trend.recentMonths)}–${last(trend.recentMonths)} vs ${first(trend.priorMonths)}–${last(trend.priorMonths)}, complete months only`
}

export function DashboardSpendTrendChart({
  data,
  trend,
}: DashboardSpendTrendChartProps) {
  const total = data.reduce((sum, p) => sum + p.spend + p.rebate, 0)
  const hasData = total > 0
  const partialMonth = trend.partialMonthKey
  const monthLabel = (ym: string) =>
    ym === partialMonth
      ? `${formatMonthLabel(ym)}${MONTH_TO_DATE_SUFFIX}`
      : formatMonthLabel(ym)
  const basis = spendTrendBasisLabel(trend)

  const trendBadge = (() => {
    const sign = trend.changePct > 0 ? "+" : ""
    if (trend.trend === "up")
      return (
        <Badge
          className="bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-0 gap-1"
          title={basis}
        >
          <TrendingUpIcon className="h-3 w-3" />
          {sign}
          {trend.changePct.toFixed(1)}%
        </Badge>
      )
    if (trend.trend === "down")
      return (
        <Badge
          className="bg-red-500/15 text-red-600 dark:text-red-400 border-0 gap-1"
          title={basis}
        >
          <TrendingDownIcon className="h-3 w-3" />
          {sign}
          {trend.changePct.toFixed(1)}%
        </Badge>
      )
    return (
      <Badge variant="secondary" className="gap-1" title={basis}>
        <MinusIcon className="h-3 w-3" />
        Stable
      </Badge>
    )
  })()

  return (
    <Card>
      <CardHeader>
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <TrendingUpIcon className="h-5 w-5 text-muted-foreground" />
            <div>
              <CardTitle>Monthly Spend & Rebate</CardTitle>
              <CardDescription>
                Rolling 12-month spend alongside rebate earned. The current
                month is month to date; the trend compares complete months.
              </CardDescription>
            </div>
          </div>
          {hasData ? trendBadge : null}
        </div>
      </CardHeader>
      <CardContent>
        {hasData ? (
          <ResponsiveContainer width="100%" height={320}>
            <BarChart data={data} margin={{ top: 12, right: 12, left: 0, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" className="stroke-muted" />
              <XAxis
                dataKey="month"
                tickFormatter={(value: string) =>
                  value === partialMonth ? `${formatMonthLabel(value)}*` : formatMonthLabel(value)
                }
                className="text-xs"
              />
              <YAxis
                tickFormatter={(value) => formatCompactCurrency(Number(value))}
                className="text-xs"
                width={60}
              />
              <Tooltip
                contentStyle={chartTooltipStyle}
                labelFormatter={(label) =>
                  typeof label === "string" ? monthLabel(label) : label
                }
                formatter={(value, name) => [
                  formatCompactCurrency(Number(value)),
                  String(name),
                ]}
              />
              <Legend
                verticalAlign="top"
                height={28}
                iconType="circle"
                wrapperStyle={{ fontSize: "0.75rem" }}
              />
              <Bar dataKey="spend" name="Spend" fill="var(--chart-1)" radius={[4, 4, 0, 0]}>
                {data.map((p) => (
                  <Cell
                    key={p.month}
                    fillOpacity={p.month === partialMonth ? 0.4 : 1}
                  />
                ))}
              </Bar>
              <Bar
                dataKey="rebate"
                name="Rebate"
                fill="var(--chart-2)"
                radius={[4, 4, 0, 0]}
              >
                {data.map((p) => (
                  <Cell
                    key={p.month}
                    fillOpacity={p.month === partialMonth ? 0.4 : 1}
                  />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        ) : (
          <div className="flex h-[320px] flex-col items-center justify-center text-muted-foreground">
            <TrendingUpIcon className="mb-3 h-10 w-10 opacity-50" />
            <p className="font-medium">No spend activity in last 12 months</p>
            <p className="text-xs mt-1">Import COG data to see trend</p>
          </div>
        )}
      </CardContent>
    </Card>
  )
}
