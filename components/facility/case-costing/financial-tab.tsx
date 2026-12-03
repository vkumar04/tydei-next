"use client"

import { useMemo } from "react"
import {
  BarChart,
  Bar,
  CartesianGrid,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  ReferenceLine,
} from "recharts"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Skeleton } from "@/components/ui/skeleton"
import { EmptyState } from "@/components/shared/empty-state"
import { TrendingUp } from "lucide-react"
import { formatCurrency } from "@/lib/formatting"
import {
  estimatedCoverageSuffix,
  formatPricedMarginPct,
  pricedCoverageLabel,
} from "@/lib/case-costing/priced-margin"
import {
  contractedMarginNote,
  reimbursementHeadline,
} from "@/lib/case-costing/reimbursement-display"
import { chartTooltipStyle } from "@/lib/chart-config"
import type { FacilityAverages } from "@/lib/case-costing/facility-averages"
import type { Surgeon } from "@/lib/case-costing/surgeon-derivation"

interface FinancialTabProps {
  averages: FacilityAverages | null
  scorecards: Surgeon[]
  isLoading: boolean
}

export function FinancialTab({
  averages,
  scorecards,
  isLoading,
}: FinancialTabProps) {
  const chartData = useMemo(() => {
    return [...scorecards]
      .sort((a, b) => b.caseCount - a.caseCount)
      .flatMap((s) =>
        s.avgMarginPct === null
          ? []
          : [
              {
                surgeon: shortenName(s.name),
                marginPct: Number(s.avgMarginPct.toFixed(1)),
                coverage: `${pricedCoverageLabel(s.pricedCaseCount, s.caseCount)}${estimatedCoverageSuffix(s.estimatedCaseCount)}`,
              },
            ],
      )
      .slice(0, 10)
  }, [scorecards])

  const facilityMarginPct = averages?.avgMarginPct ?? null
  const coverage = averages
    ? `${pricedCoverageLabel(averages.pricedCaseCount, averages.caseCount)}${estimatedCoverageSuffix(averages.estimatedCaseCount)}`
    : null
  const contractedOnly = averages ? contractedMarginNote(averages) : null

  if (isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-28 w-full" />
        <Skeleton className="h-[320px] w-full" />
      </div>
    )
  }

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Facility averages</CardTitle>
        </CardHeader>
        <CardContent>
          {averages && averages.estimatedCaseCount > 0 && (
            <p
              className="mb-3 text-sm text-muted-foreground"
              data-testid="financial-reimbursement-split"
            >
              Reimbursement{" "}
              <span className="font-medium tabular-nums text-foreground">
                {reimbursementHeadline(averages)}
              </span>
            </p>
          )}
          <div className="grid gap-3 sm:grid-cols-4">
            <Stat
              label="Avg case cost"
              value={formatCurrency(averages?.avgCaseCost ?? 0)}
              sublabel={`all ${averages?.caseCount ?? 0} cases`}
            />
            <Stat
              label="Avg reimbursement"
              value={
                averages?.avgReimbursementPerPricedCase != null
                  ? formatCurrency(averages.avgReimbursementPerPricedCase)
                  : "—"
              }
              sublabel={
                averages?.avgPricedCaseCost != null
                  ? `per priced case · avg cost ${formatCurrency(averages.avgPricedCaseCost)} on those cases`
                  : "per priced case"
              }
            />
            <Stat
              label="Avg margin %"
              value={formatPricedMarginPct(facilityMarginPct)}
              sublabel={
                coverage ? [coverage, contractedOnly].filter(Boolean).join(" · ") : undefined
              }
              tone={
                facilityMarginPct === null
                  ? "muted"
                  : facilityMarginPct >= 30
                    ? "positive"
                    : facilityMarginPct > 0
                      ? "warn"
                      : "muted"
              }
            />
            <Stat
              label="Avg OR time"
              value={
                averages?.avgTimeInOrMinutes
                  ? `${Math.round(averages.avgTimeInOrMinutes)} min`
                  : "—"
              }
            />
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">
            Margin % by surgeon, priced cases only (top 10 by volume)
          </CardTitle>
        </CardHeader>
        <CardContent>
          {chartData.length === 0 ? (
            <EmptyState
              icon={TrendingUp}
              title="Not enough data"
              description="Margin trends require cases with reimbursement data."
            />
          ) : (
            <ResponsiveContainer width="100%" height={320}>
              <BarChart
                data={chartData}
                margin={{ top: 10, right: 20, left: 10, bottom: 10 }}
              >
                <CartesianGrid strokeDasharray="3 3" className="stroke-muted" />
                <XAxis
                  dataKey="surgeon"
                  tick={{ fontSize: 11 }}
                  interval={0}
                  angle={-25}
                  textAnchor="end"
                  height={60}
                />
                <YAxis
                  tick={{ fontSize: 11 }}
                  tickFormatter={(v: number) => `${v}%`}
                />
                <Tooltip
                  formatter={(value, _name, item) => {
                    const n =
                      typeof value === "number" ? value : Number(value ?? 0)
                    const rowCoverage =
                      (item?.payload as { coverage?: string } | undefined)?.coverage
                    return [
                      `${n.toFixed(1)}%${rowCoverage ? ` · ${rowCoverage}` : ""}`,
                      "Margin %",
                    ]
                  }}
                  contentStyle={chartTooltipStyle}
                />
                {facilityMarginPct !== null && (
                    <ReferenceLine
                      y={Number(facilityMarginPct.toFixed(1))}
                      stroke="var(--muted-foreground)"
                      strokeDasharray="4 2"
                      label={{
                        value: `Facility avg ${facilityMarginPct.toFixed(1)}% · ${coverage}`,
                        position: "insideTopRight",
                        fill: "var(--muted-foreground)",
                        fontSize: 10,
                      }}
                    />
                  )}
                <Bar dataKey="marginPct" fill="var(--chart-1)" radius={4} />
              </BarChart>
            </ResponsiveContainer>
          )}
        </CardContent>
      </Card>
    </div>
  )
}

interface StatProps {
  label: string
  value: string
  sublabel?: string
  tone?: "positive" | "warn" | "muted"
}

function Stat({ label, value, sublabel, tone }: StatProps) {
  const toneClass =
    tone === "positive"
      ? "text-green-600 dark:text-green-400"
      : tone === "warn"
        ? "text-amber-600 dark:text-amber-400"
        : tone === "muted"
          ? "text-muted-foreground"
          : ""
  return (
    <div className="rounded-lg border p-3">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className={`text-lg font-bold tabular-nums ${toneClass}`}>{value}</p>
      {sublabel && <p className="text-xs text-muted-foreground">{sublabel}</p>}
    </div>
  )
}

function shortenName(name: string): string {
  if (name.length <= 16) return name
  return `${name.slice(0, 15)}…`
}
