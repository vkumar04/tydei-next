"use client"

import { keyedBy } from "@/lib/utils/keyed-list"
import { useState, useMemo } from "react"
import {
  PieChart,
  Pie,
  Cell,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
} from "recharts"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Progress } from "@/components/ui/progress"
import { ChartCard } from "@/components/shared/charts/chart-card"
import { CHART_COLORS, chartTooltipStyle } from "@/lib/chart-config"
import { formatCalendarDate, formatCurrency } from "@/lib/formatting"
import { TrendingUp, TrendingDown, ChevronDown } from "lucide-react"
import type { MarketShareData } from "@/lib/actions/vendor-analytics"
import { INDUSTRY_AVERAGE_SHARE_PCT } from "@/lib/vendor/market-share-labels"
import { marketShareDeltaPp } from "@/lib/vendor/market-share-rows"

interface MarketShareChartsProps {
  data: MarketShareData
}

export function MarketShareCharts({ data }: MarketShareChartsProps) {
  const [expandedCategory, setExpandedCategory] = useState<string | null>(null)

  const facilityBars = data.byFacility.map((f) => ({
    facility: f.facility,
    share: Math.round(f.sharePct * 10) / 10,
  }))

  const pieData = data.byCategory.map((c) => ({
    name: c.category,
    value: Math.round(c.sharePct * 10) / 10,
  }))

  const overallShare = Math.round(data.overall.sharePct * 10) / 10
  const deltaPp = marketShareDeltaPp(
    data.overall.sharePct,
    data.prior !== null ? data.prior.sharePct : null,
  )

  const vsIndustry = overallShare - INDUSTRY_AVERAGE_SHARE_PCT

  const topCategory = useMemo(() => {
    if (pieData.length === 0) return null
    return pieData.reduce((best, c) => (c.value > best.value ? c : best), pieData[0])
  }, [pieData])

  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-3">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">
              Current Market Share
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="flex items-baseline gap-2">
              <span className="text-3xl font-bold">{overallShare}%</span>
              {deltaPp !== null ? (
                <div
                  className={`flex items-center text-sm ${
                    deltaPp > 0
                      ? "text-green-600 dark:text-green-400"
                      : deltaPp < 0
                        ? "text-red-600 dark:text-red-400"
                        : "text-muted-foreground"
                  }`}
                >
                  {deltaPp > 0 ? (
                    <TrendingUp className="h-4 w-4 mr-1" aria-hidden="true" />
                  ) : deltaPp < 0 ? (
                    <TrendingDown className="h-4 w-4 mr-1" aria-hidden="true" />
                  ) : null}
                  {deltaPp > 0 ? "+" : ""}
                  {deltaPp.toFixed(1)} pts
                </div>
              ) : null}
            </div>
            <p className="text-xs text-muted-foreground mt-1">
              {data.prior !== null
                ? `vs ${data.prior.sharePct.toFixed(1)}% in the prior period (${formatCalendarDate(data.prior.from)} – ${formatCalendarDate(data.prior.to)})`
                : "No prior period to compare"}
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">
              vs Industry Average
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="flex items-baseline gap-2">
              <span
                className={`text-3xl font-bold ${
                  vsIndustry >= 0
                    ? "text-green-600 dark:text-green-400"
                    : "text-red-600 dark:text-red-400"
                }`}
              >
                {vsIndustry >= 0 ? "+" : ""}
                {vsIndustry.toFixed(1)}%
              </span>
            </div>
            <p className="text-xs text-muted-foreground mt-1">
              Industry avg: {INDUSTRY_AVERAGE_SHARE_PCT}%
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">
              Top Category
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="flex items-baseline gap-2">
              <span className="text-3xl font-bold">{topCategory?.name ?? "N/A"}</span>
            </div>
            <p className="text-xs text-muted-foreground mt-1">
              {topCategory ? `${topCategory.value}% market share` : "No data"}
            </p>
          </CardContent>
        </Card>
      </div>

      <ChartCard
        title="Market Share by Facility"
        description="Your share of spend in the categories you sell at each facility"
      >
        <ResponsiveContainer width="100%" height={300}>
          <BarChart data={facilityBars} layout="vertical">
            <CartesianGrid strokeDasharray="3 3" className="stroke-muted" />
            <XAxis
              type="number"
              domain={[0, 100]}
              tickFormatter={(v: number) => `${v}%`}
              tick={{ fontSize: 12, fill: "var(--muted-foreground)" }}
              tickLine={{ stroke: "var(--border)" }}
              axisLine={{ stroke: "var(--border)" }}
            />
            <YAxis
              type="category"
              dataKey="facility"
              tick={{ fontSize: 12, fill: "var(--foreground)" }}
              tickLine={{ stroke: "var(--border)" }}
              axisLine={{ stroke: "var(--border)" }}
              width={120}
            />
            <Tooltip
              formatter={(v) => [`${Number(v)}%`, "Market Share"]}
              contentStyle={chartTooltipStyle}
            />
            <Bar dataKey="share" fill="var(--chart-2)" radius={[0, 4, 4, 0]} name="Market Share" />
          </BarChart>
        </ResponsiveContainer>
      </ChartCard>

      <div className="grid gap-4 lg:grid-cols-2">
        <ChartCard title="Market Share by Category" description="Your sales as a share of facility category spend">
          <ResponsiveContainer width="100%" height={300}>
            <PieChart>
              <Pie
                data={pieData}
                dataKey="value"
                nameKey="name"
                cx="50%"
                cy="50%"
                outerRadius={100}
                label={({ name, value }) => `${name ?? ""}: ${value ?? 0}%`}
              >
                {keyedBy(pieData, (d) => d.name).map(({ key }, i) => (
                  <Cell key={key} fill={CHART_COLORS[i % CHART_COLORS.length]} />
                ))}
              </Pie>
              <Tooltip contentStyle={chartTooltipStyle} formatter={(v) => [`${Number(v)}%`, "Share"]} />
            </PieChart>
          </ResponsiveContainer>
        </ChartCard>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Category Breakdown</CardTitle>
            <CardDescription>Your market share by product category</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="space-y-4">
              {data.byCategory.map((item) => {
                const share = Math.round(item.sharePct)

                return (
                  <div key={item.category} className="space-y-2">
                    <button
                      className="w-full text-left"
                      aria-label={`${item.category}: ${share}% market share. Toggle details`}
                      aria-expanded={expandedCategory === item.category}
                      onClick={() =>
                        setExpandedCategory(
                          expandedCategory === item.category ? null : item.category
                        )
                      }
                    >
                      <div className="flex items-center justify-between p-3 rounded-lg hover:bg-muted/50 transition-colors">
                        <div className="flex items-center gap-3">
                          <ChevronDown
                            className={`h-4 w-4 text-muted-foreground transition-transform ${
                              expandedCategory === item.category ? "rotate-0" : "-rotate-90"
                            }`}
                          />
                          <span className="font-medium">{item.category}</span>
                        </div>
                        <span className="text-lg font-bold">{share}%</span>
                      </div>
                    </button>
                    <div className="flex items-center gap-4 px-3">
                      <Progress value={share} className="flex-1" />
                      <span className="text-sm text-muted-foreground w-24 text-right">
                        {share}% of category
                      </span>
                    </div>

                    {expandedCategory === item.category && (
                      <div className="ml-8 mt-2 p-4 rounded-lg bg-muted/30 border">
                        <div className="flex items-center justify-between py-2">
                          <span className="text-sm text-muted-foreground">Your Sales</span>
                          <span className="text-sm font-medium">
                            {formatCurrency(item.vendorShare)}
                          </span>
                        </div>
                        <div className="flex items-center justify-between py-2">
                          <span className="text-sm text-muted-foreground">Total Market</span>
                          <span className="text-sm font-medium">
                            {formatCurrency(item.totalMarket)}
                          </span>
                        </div>
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          </CardContent>
        </Card>
      </div>

    </div>
  )
}
