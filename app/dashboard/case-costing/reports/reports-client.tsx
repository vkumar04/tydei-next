"use client"

import { placeholderKeys } from "@/lib/utils/keyed-list"
import { useMemo, useState } from "react"
import Link from "next/link"
import { Skeleton } from "@/components/ui/skeleton"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Label } from "@/components/ui/label"
import { CostDistributionChart } from "@/components/facility/case-costing/cost-distribution-chart"
import { SurgeonVendorSpendReport } from "@/components/facility/case-costing/surgeon-vendor-spend-report"
import { DataTable } from "@/components/shared/tables/data-table"
import { surgeonComparisonColumns } from "@/components/facility/case-costing/report-surgeon-comparison-columns"
import { procedureAnalysisColumns } from "@/components/facility/case-costing/report-procedure-analysis-columns"
import { rebateContributionColumns } from "@/components/facility/case-costing/report-rebate-contribution-columns"
import { trueMarginColumns } from "@/components/facility/case-costing/report-true-margin-columns"
import {
  useCaseCostingReport,
  useCases,
  useSurgeonRebateContribution,
  useSurgeonVendorSpend,
  useTrueMarginReport,
} from "@/hooks/use-case-costing"
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
} from "recharts"
import { ChartCard } from "@/components/shared/charts/chart-card"
import { chartTooltipStyle } from "@/lib/chart-config"
import { useMountTime } from "@/hooks/use-mount-time"
import {
  avgMarginPerPricedCase,
  estimatedCoverageSuffix,
  pricedCaseMargin,
  pricedCoverageLabel,
} from "@/lib/case-costing/priced-margin"
import {
  compactReimbursement,
  contractedMarginNote,
  reimbursementHeadline,
} from "@/lib/case-costing/reimbursement-display"
import {
  ArrowLeft,
  TrendingUp,
  Download,
  Filter,
  Printer,
  Mail,
  Stethoscope,
  DollarSign,
  Target,
  User,
  Activity,
  BarChart3,
  Sparkles,
  Store,
} from "lucide-react"

interface CaseCostingReportsClientProps {
  facilityId: string
}

type ReportTab =
  | "surgeon-comparison"
  | "procedure-analysis"
  | "cost-trends"
  | "rebate-contribution"
  | "true-margin"
  | "surgeon-vendor-spend"

type DateRange =
  | "1month"
  | "3months"
  | "6months"
  | "12months"
  | "24months"
  | "36months"
  | "60months"
  | "ytd"
  | "all"

function formatSignedDollars(value: number): string {
  const rounded = Math.round(value)
  return `${rounded < 0 ? "-" : ""}$${Math.abs(rounded).toLocaleString()}`
}

function getDateFrom(range: DateRange, now: Date): string | undefined {
  if (range === "all") return undefined
  const d = new Date(now)
  if (range === "1month") d.setMonth(d.getMonth() - 1)
  else if (range === "3months") d.setMonth(d.getMonth() - 3)
  else if (range === "6months") d.setMonth(d.getMonth() - 6)
  else if (range === "12months") d.setFullYear(d.getFullYear() - 1)
  else if (range === "24months") d.setFullYear(d.getFullYear() - 2)
  else if (range === "36months") d.setFullYear(d.getFullYear() - 3)
  else if (range === "60months") d.setFullYear(d.getFullYear() - 5)
  else if (range === "ytd") {
    d.setMonth(0)
    d.setDate(1)
  }
  return d.toISOString().slice(0, 10)
}

export function CaseCostingReportsClient({ facilityId }: CaseCostingReportsClientProps) {
  const [dateRange, setDateRange] = useState<DateRange>("12months")
  const [selectedSurgeon, setSelectedSurgeon] = useState<string>("all")
  const [selectedProcedure, setSelectedProcedure] = useState<string>("all")
  const [activeTab, setActiveTab] = useState<ReportTab>("surgeon-comparison")

  const now = useMountTime()
  const dateFrom = getDateFrom(dateRange, now)
  const todayIso = now.toISOString().slice(0, 10)
  const trueMarginPeriodStart =
    dateFrom ??
    (() => {
      const d = new Date(now)
      d.setFullYear(d.getFullYear() - 5)
      return d.toISOString().slice(0, 10)
    })()

  const { data: report, isLoading } = useCaseCostingReport(
    facilityId,
    dateFrom ? { dateFrom } : undefined
  )
  const casesPageSize = Math.max(report?.totalCases ?? 0, 500)
  const { data: casesData } = useCases(facilityId, {
    pageSize: casesPageSize,
    ...(dateFrom ? { dateFrom } : {}),
  })
  const { data: trueMargin, isLoading: trueMarginLoading } =
    useTrueMarginReport(facilityId, trueMarginPeriodStart, todayIso)

  const { data: surgeonRebates } = useSurgeonRebateContribution(
    facilityId,
    dateFrom ? { dateFrom } : undefined
  )

  const { data: surgeonVendorSpend, isLoading: svsLoading } =
    useSurgeonVendorSpend(facilityId, dateFrom ? { dateFrom } : undefined)

  const cases = useMemo(() => casesData?.cases ?? [], [casesData])

  const rebateMap = useMemo(() => {
    const m = new Map<string, number>()
    for (const r of surgeonRebates ?? []) m.set(r.name, r.attributedRebate)
    return m
  }, [surgeonRebates])

  const filteredCases = useMemo(
    () =>
      cases.filter(
        (c) =>
          (selectedSurgeon === "all" || c.surgeonName === selectedSurgeon) &&
          (selectedProcedure === "all" ||
            c.primaryCptCode === selectedProcedure)
      ),
    [cases, selectedSurgeon, selectedProcedure]
  )

  const surgeonStats = useMemo(() => {
    const map = new Map<string, typeof filteredCases>()
    for (const c of filteredCases) {
      const name = c.surgeonName ?? "Unknown"
      const list = map.get(name)
      if (list) list.push(c)
      else map.set(name, [c])
    }
    return Array.from(map.entries())
      .map(([name, list]) => {
        const priced = pricedCaseMargin(list)
        const compliant = list.filter((c) => c.complianceStatus === "compliant").length
        return {
          name,
          cases: list.length,
          pricedCases: priced.pricedCaseCount,
          estimatedCases: priced.split.estimatedCaseCount,
          totalSpend: list.reduce((s, c) => s + c.totalSpend, 0),
          avgMarginPerPricedCase: avgMarginPerPricedCase(priced),
          complianceRate: (compliant / list.length) * 100,
          totalReimbursement: priced.pricedReimbursement,
        }
      })
      .sort((a, b) => b.totalSpend - a.totalSpend)
  }, [filteredCases])

  const cptStats = useMemo(() => {
    const map = new Map<
      string,
      { count: number; costs: number[] }
    >()
    for (const c of filteredCases) {
      const code = c.primaryCptCode ?? "N/A"
      const entry = map.get(code) ?? { count: 0, costs: [] }
      entry.count++
      entry.costs.push(c.totalSpend)
      map.set(code, entry)
    }
    return Array.from(map.entries())
      .map(([code, d]) => {
        const sorted = [...d.costs].sort((a, b) => a - b)
        const avg = d.costs.reduce((s, v) => s + v, 0) / d.costs.length
        return {
          code,
          count: d.count,
          avgCost: avg,
          minCost: sorted[0] ?? 0,
          maxCost: sorted[sorted.length - 1] ?? 0,
        }
      })
      .sort((a, b) => b.count - a.count)
  }, [filteredCases])

  const monthlySummary = useMemo(() => {
    const map = new Map<string, typeof filteredCases>()
    for (const c of filteredCases) {
      const month = c.dateOfSurgery.slice(0, 7)
      const list = map.get(month)
      if (list) list.push(c)
      else map.set(month, [c])
    }
    return Array.from(map.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([month, list]) => {
        const priced = pricedCaseMargin(list)
        return {
          month,
          cases: list.length,
          pricedCases: priced.pricedCaseCount,
          spend: list.reduce((s, c) => s + c.totalSpend, 0),
          reimbursement: priced.pricedReimbursement,
          estimatedReimbursement: priced.split.estimatedReimbursement,
          estimatedCases: priced.split.estimatedCaseCount,
          pricedMargin: priced.pricedCaseCount > 0 ? priced.pricedMargin : null,
        }
      })
  }, [filteredCases])

  const rebateStats = useMemo(() => {
    const map = new Map<
      string,
      { cases: number; spend: number; compliant: number }
    >()
    for (const c of filteredCases) {
      const name = c.surgeonName ?? "Unknown"
      const entry = map.get(name) ?? { cases: 0, spend: 0, compliant: 0 }
      entry.cases++
      entry.spend += c.totalSpend
      if (c.complianceStatus === "compliant") entry.compliant++
      map.set(name, entry)
    }
    return Array.from(map.entries())
      .map(([name, d]) => ({
        name,
        cases: d.cases,
        spend: d.spend,
        estRebate: rebateMap.get(name) ?? 0,
        complianceRate: d.cases > 0 ? (d.compliant / d.cases) * 100 : 0,
      }))
      .sort((a, b) => b.estRebate - a.estRebate)
  }, [filteredCases, rebateMap])

  const surgeonOptions = useMemo(() => {
    const set = new Set<string>()
    for (const c of cases) if (c.surgeonName) set.add(c.surgeonName)
    return Array.from(set)
  }, [cases])

  const procedureOptions = useMemo(() => {
    const set = new Set<string>()
    for (const c of cases) if (c.primaryCptCode) set.add(c.primaryCptCode)
    return Array.from(set)
  }, [cases])

  const totalRebates = useMemo(
    () => rebateStats.reduce((s, r) => s + r.estRebate, 0),
    [rebateStats]
  )

  if (isLoading) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-8 w-48" />
        <div className="grid gap-4 sm:grid-cols-3">
          {placeholderKeys(6).map((k) => (
            <Skeleton key={k} className="h-[100px] rounded-xl" />
          ))}
        </div>
        <Skeleton className="h-[300px] rounded-xl" />
      </div>
    )
  }

  if (!report) return null

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 items-center gap-3">
          <Button
            asChild
            variant="ghost"
            size="icon"
            className="shrink-0"
            aria-label="Back to Case Costing"
          >
            <Link href="/dashboard/case-costing">
              <ArrowLeft className="h-4 w-4" />
            </Link>
          </Button>
          <div className="min-w-0">
            <h1 className="text-2xl font-bold tracking-tight">
              Case Costing Reports
            </h1>
            <p className="text-sm text-muted-foreground">
              Surgeon performance, procedure analytics, and cost analysis
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm">
            <Printer className="mr-2 h-4 w-4" />
            Print
          </Button>
          <Button variant="outline" size="sm">
            <Mail className="mr-2 h-4 w-4" />
            Email
          </Button>
          <Button size="sm">
            <Download className="mr-2 h-4 w-4" />
            Export PDF
          </Button>
        </div>
      </div>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base flex items-center gap-2">
            <Filter className="h-4 w-4" />
            Report Filters
          </CardTitle>
        </CardHeader>
        <CardContent>
          <div className="grid gap-4 md:grid-cols-4">
            <div className="space-y-2">
              <Label>Report Type</Label>
              <Select
                value={activeTab}
                onValueChange={(v) => setActiveTab(v as ReportTab)}
              >
                <SelectTrigger aria-label="Report type">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="surgeon-comparison">
                    Surgeon Comparison
                  </SelectItem>
                  <SelectItem value="procedure-analysis">
                    Procedure Analysis
                  </SelectItem>
                  <SelectItem value="cost-trends">Cost Trends</SelectItem>
                  <SelectItem value="rebate-contribution">
                    Rebate Contribution
                  </SelectItem>
                  <SelectItem value="true-margin">True Margin</SelectItem>
                  <SelectItem value="surgeon-vendor-spend">
                    Surgeon Vendor Spend
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label>Surgeon</Label>
              <Select
                value={selectedSurgeon}
                onValueChange={setSelectedSurgeon}
              >
                <SelectTrigger aria-label="Filter by surgeon">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Surgeons</SelectItem>
                  {surgeonOptions.map((name) => (
                    <SelectItem key={name} value={name}>
                      {name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label>Procedure</Label>
              <Select
                value={selectedProcedure}
                onValueChange={setSelectedProcedure}
              >
                <SelectTrigger aria-label="Filter by procedure">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Procedures</SelectItem>
                  {procedureOptions.map((code) => (
                    <SelectItem key={code} value={code}>
                      {code}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label>Date Range</Label>
              <Select
                value={dateRange}
                onValueChange={(v) => setDateRange(v as DateRange)}
              >
                <SelectTrigger aria-label="Date range">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="1month">Last Month</SelectItem>
                  <SelectItem value="3months">Last 3 Months</SelectItem>
                  <SelectItem value="6months">Last 6 Months</SelectItem>
                  <SelectItem value="12months">Last 12 Months</SelectItem>
                  <SelectItem value="24months">Last 2 Years</SelectItem>
                  <SelectItem value="36months">Last 3 Years</SelectItem>
                  <SelectItem value="60months">Last 5 Years</SelectItem>
                  <SelectItem value="ytd">Year to Date</SelectItem>
                  <SelectItem value="all">All Time</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
        </CardContent>
      </Card>

      <div className="grid gap-4 md:grid-cols-4">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Total Cases</CardTitle>
            <Stethoscope className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">
              {report.totalCases.toLocaleString()}
            </div>
            <p className="text-xs text-muted-foreground">
              {filteredCases.length} in selected range
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Total Rebates</CardTitle>
            <DollarSign className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">
              ${Math.round(totalRebates).toLocaleString()}
            </div>
            <p className="text-xs text-muted-foreground">
              From contract rebate rates
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">
              Avg Margin / Priced Case
            </CardTitle>
            <TrendingUp className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">
              {report.avgMarginPerPricedCase === null
                ? "—"
                : formatSignedDollars(report.avgMarginPerPricedCase)}
            </div>
            <p className="text-xs text-muted-foreground">
              {pricedCoverageLabel(report.pricedCaseCount, report.totalCases)}
              {estimatedCoverageSuffix(report.estimatedCaseCount)}
            </p>
            {report.estimatedCaseCount > 0 && (
              <p
                className="text-xs text-muted-foreground"
                data-testid="report-reimbursement-split"
              >
                Reimbursement {reimbursementHeadline(report)}
              </p>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">
              Contract Compliance
            </CardTitle>
            <Target className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">
              {Math.round(report.complianceRate)}%
            </div>
            <p className="text-xs text-muted-foreground">
              On-contract share of case supply spend
            </p>
          </CardContent>
        </Card>
      </div>

      <CostDistributionChart cases={filteredCases} />

      <Tabs
        value={activeTab}
        onValueChange={(v) => setActiveTab(v as ReportTab)}
        className="space-y-4"
      >
        <TabsList>
          <TabsTrigger value="surgeon-comparison" className="gap-2">
            <User className="h-4 w-4" />
            Surgeon Comparison
          </TabsTrigger>
          <TabsTrigger value="procedure-analysis" className="gap-2">
            <Activity className="h-4 w-4" />
            Procedure Analysis
          </TabsTrigger>
          <TabsTrigger value="cost-trends" className="gap-2">
            <BarChart3 className="h-4 w-4" />
            Cost Trends
          </TabsTrigger>
          <TabsTrigger value="rebate-contribution" className="gap-2">
            <DollarSign className="h-4 w-4" />
            Rebate Contribution
          </TabsTrigger>
          <TabsTrigger value="true-margin" className="gap-2">
            <Sparkles className="h-4 w-4" />
            True Margin
          </TabsTrigger>
          <TabsTrigger value="surgeon-vendor-spend" className="gap-2">
            <Store className="h-4 w-4" />
            Surgeon Vendor Spend
          </TabsTrigger>
        </TabsList>

        <TabsContent value="surgeon-comparison">
          <Card>
            <CardHeader>
              <CardTitle>Surgeon Performance</CardTitle>
            </CardHeader>
            <CardContent>
              {surgeonStats.length === 0 ? (
                <p className="text-sm text-muted-foreground">No surgeon data available.</p>
              ) : (
                <DataTable
                  columns={surgeonComparisonColumns}
                  data={surgeonStats}
                  enableColumnFilters
                  searchKey="name"
                  searchPlaceholder="Search surgeon…"
                  getRowId={(row) => row.name}
                  pagination
                />
              )}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="procedure-analysis">
          <Card>
            <CardHeader>
              <CardTitle>CPT Code Breakdown</CardTitle>
            </CardHeader>
            <CardContent>
              {cptStats.length === 0 ? (
                <p className="text-sm text-muted-foreground">No procedure data available.</p>
              ) : (
                <DataTable
                  columns={procedureAnalysisColumns}
                  data={cptStats}
                  enableColumnFilters
                  searchKey="code"
                  searchPlaceholder="Search CPT code…"
                  getRowId={(row) => row.code}
                  pagination
                />
              )}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="cost-trends" className="space-y-6">
          {report.monthlyCosts.length > 0 && (
            <ChartCard title="Monthly Costs" description="Spend vs. reimbursement by month">
              <ResponsiveContainer width="100%" height={280}>
                <BarChart data={report.monthlyCosts}>
                  <CartesianGrid strokeDasharray="3 3" className="stroke-muted" />
                  <XAxis dataKey="month" tick={{ fontSize: 10 }} className="fill-muted-foreground" />
                  <YAxis
                    tickFormatter={(v: number) => `$${(v / 1000).toFixed(0)}k`}
                    className="fill-muted-foreground"
                    tick={{ fontSize: 11 }}
                  />
                  <Tooltip
                    formatter={(v) => [`$${Number(v).toLocaleString()}`, ""]}
                    contentStyle={chartTooltipStyle}
                  />
                  <Bar dataKey="spend" name="Spend" fill="var(--primary)" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="reimbursement" name="Reimbursement" fill="var(--muted-foreground)" radius={[4, 4, 0, 0]} opacity={0.5} />
                </BarChart>
              </ResponsiveContainer>
            </ChartCard>
          )}

          <Card>
            <CardHeader>
              <CardTitle>Monthly Summary</CardTitle>
            </CardHeader>
            <CardContent>
              {monthlySummary.length === 0 ? (
                <p className="text-sm text-muted-foreground">No monthly data available.</p>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Month</TableHead>
                      <TableHead className="text-right">Cases</TableHead>
                      <TableHead className="text-right">Total Spend</TableHead>
                      <TableHead className="text-right">Reimbursement</TableHead>
                      <TableHead className="text-right">Margin · priced cases</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {monthlySummary.map((m) => (
                      <TableRow key={m.month}>
                        <TableCell className="font-medium">{m.month}</TableCell>
                        <TableCell className="text-right">{m.cases}</TableCell>
                        <TableCell className="text-right">
                          ${Math.round(m.spend).toLocaleString()}
                        </TableCell>
                        <TableCell className="text-right">
                          ${Math.round(m.reimbursement).toLocaleString()}
                          {m.estimatedCases > 0 && (
                            <div className="text-xs text-muted-foreground">
                              {compactReimbursement(m.estimatedReimbursement)} estimated ·{" "}
                              {m.estimatedCases} case{m.estimatedCases === 1 ? "" : "s"}
                            </div>
                          )}
                        </TableCell>
                        <TableCell className="text-right">
                          {m.pricedMargin === null ? (
                            <span className="text-muted-foreground">—</span>
                          ) : (
                            <span
                              className={
                                m.pricedMargin >= 0
                                  ? "text-green-600 dark:text-green-400"
                                  : "text-red-600 dark:text-red-400"
                              }
                            >
                              {formatSignedDollars(m.pricedMargin)}
                            </span>
                          )}
                          <div className="text-xs text-muted-foreground">
                            {pricedCoverageLabel(m.pricedCases, m.cases)}
                            {estimatedCoverageSuffix(m.estimatedCases)}
                          </div>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="rebate-contribution">
          <Card>
            <CardHeader>
              <CardTitle>Per-Surgeon Rebate Summary</CardTitle>
            </CardHeader>
            <CardContent>
              {rebateStats.length === 0 ? (
                <p className="text-sm text-muted-foreground">No rebate data available.</p>
              ) : (
                <>
                  <DataTable
                    columns={rebateContributionColumns}
                    data={rebateStats}
                    enableColumnFilters
                    searchKey="name"
                    searchPlaceholder="Search surgeon…"
                    getRowId={(row) => row.name}
                    pagination
                  />

                  <div className="mt-4 flex items-center gap-4 rounded-lg bg-muted/50 p-4">
                    <div>
                      <p className="text-sm font-medium">Total Estimated Rebate</p>
                      <p className="text-2xl font-bold text-green-600 dark:text-green-400">
                        ${Math.round(rebateStats.reduce((s, r) => s + r.estRebate, 0)).toLocaleString()}
                      </p>
                    </div>
                    <div className="ml-auto text-right">
                      <p className="text-sm text-muted-foreground">Across {rebateStats.length} surgeons</p>
                      <p className="text-sm text-muted-foreground">
                        Avg compliance:{" "}
                        {rebateStats.length > 0
                          ? Math.round(
                              rebateStats.reduce((s, r) => s + r.complianceRate, 0) /
                                rebateStats.length
                            )
                          : 0}
                        %
                      </p>
                    </div>
                  </div>
                </>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="true-margin" className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle>True Margin (per procedure)</CardTitle>
              <p className="text-sm text-muted-foreground">
                Per-procedure margin with proportional rebate
                allocation. Rebates are split across procedures by each
                vendor&apos;s spend share, sourced through the canonical
                <code className="mx-1 rounded bg-muted px-1 py-0.5 text-xs">
                  allocateRebatesToProcedures
                </code>
                helper. Window: {trueMarginPeriodStart} → {todayIso}.
              </p>
            </CardHeader>
            <CardContent>
              {trueMarginLoading ? (
                <Skeleton className="h-[300px] rounded-xl" />
              ) : !trueMargin ? (
                <p className="text-sm text-muted-foreground">
                  No true-margin data available.
                </p>
              ) : trueMargin.procedures.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  No cases in the selected window.
                </p>
              ) : (
                <>
                  <div className="mb-4 grid gap-4 sm:grid-cols-3">
                    <div className="rounded-lg border bg-muted/50 p-3">
                      <p className="text-xs text-muted-foreground">
                        Standard Margin · priced cases
                      </p>
                      <p className="text-xl font-bold">
                        $
                        {Math.round(
                          trueMargin.summary.pricedStandardMargin,
                        ).toLocaleString()}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {trueMargin.summary.standardMarginPercent != null
                          ? `${trueMargin.summary.standardMarginPercent.toFixed(1)}% on ${pricedCoverageLabel(trueMargin.summary.pricedCaseCount, trueMargin.summary.caseCount)}`
                          : "—"}
                      </p>
                    </div>
                    <div className="rounded-lg border bg-green-50 p-3 dark:bg-green-950/30">
                      <p className="text-xs text-muted-foreground">
                        True Margin (with rebates) · priced cases
                      </p>
                      <p className="text-xl font-bold text-green-700 dark:text-green-400">
                        $
                        {Math.round(
                          trueMargin.summary.pricedTrueMargin,
                        ).toLocaleString()}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {trueMargin.summary.trueMarginPercent != null
                          ? `${trueMargin.summary.trueMarginPercent.toFixed(1)}% on ${pricedCoverageLabel(trueMargin.summary.pricedCaseCount, trueMargin.summary.caseCount)}`
                          : "—"}
                      </p>
                    </div>
                    <div className="rounded-lg border bg-muted/50 p-3">
                      <p className="text-xs text-muted-foreground">
                        Rebate Allocation
                      </p>
                      <p className="text-xl font-bold text-green-700 dark:text-green-400">
                        +$
                        {Math.round(
                          trueMargin.summary.totalRebateAllocation,
                        ).toLocaleString()}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {trueMargin.summary.marginImprovementPercent != null
                          ? `all cases · +${trueMargin.summary.marginImprovementPercent.toFixed(2)} pp on priced cases`
                          : "all cases"}
                      </p>
                    </div>
                  </div>
                  <p className="mb-4 text-xs text-muted-foreground">
                    Margins above cover the{" "}
                    {trueMargin.summary.pricedCaseCount} of{" "}
                    {trueMargin.summary.caseCount} cases with a reimbursement
                    rate{estimatedCoverageSuffix(trueMargin.summary.estimatedCaseCount)}.
                    {trueMargin.summary.estimatedCaseCount > 0
                      ? ` Revenue ${reimbursementHeadline({
                          contractedReimbursement: trueMargin.summary.contractedRevenue,
                          estimatedReimbursement: trueMargin.summary.estimatedRevenue,
                          estimatedCaseCount: trueMargin.summary.estimatedCaseCount,
                        })}; standard margin ${contractedMarginNote({
                          contractedMarginPct:
                            trueMargin.summary.contractedStandardMarginPercent,
                          estimatedCaseCount: trueMargin.summary.estimatedCaseCount,
                        })}.`
                      : ""} Counting every case, with
                    unpriced cases as cost and no revenue, standard margin is $
                    {Math.round(
                      trueMargin.summary.standardMargin,
                    ).toLocaleString()}
                    .
                  </p>

                  <DataTable
                    columns={trueMarginColumns}
                    data={trueMargin.procedures}
                    enableColumnFilters
                    searchKey="procedureName"
                    searchPlaceholder="Search procedure…"
                    getRowId={(row) => row.procedureId}
                    pagination
                  />

                  {trueMargin.vendors.length > 0 && (
                    <div className="mt-6">
                      <h4 className="mb-2 text-sm font-medium">
                        Vendor Roll-up
                      </h4>
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead>Vendor</TableHead>
                            <TableHead className="text-right">
                              Total Spend
                            </TableHead>
                            <TableHead className="text-right">
                              Earned Rebate (window)
                            </TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {trueMargin.vendors.map((v) => (
                            <TableRow key={v.vendorId}>
                              <TableCell className="font-medium">
                                {v.vendorName}
                              </TableCell>
                              <TableCell className="text-right">
                                ${Math.round(v.totalSpend).toLocaleString()}
                              </TableCell>
                              <TableCell className="text-right text-green-700 dark:text-green-400">
                                +$
                                {Math.round(v.earnedRebate).toLocaleString()}
                              </TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </div>
                  )}
                </>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="surgeon-vendor-spend" className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle>Surgeon spend by vendor</CardTitle>
              <p className="text-sm text-muted-foreground">
                Each surgeon&apos;s supply spend with each vendor, from case
                supplies. Vendor is the contract&apos;s vendor for on-contract
                supplies and resolved from COG data (by SKU) for off-contract
                supplies. Compliance is on-contract ÷ total spend.
                {dateFrom ? ` Window: ${dateFrom} → ${todayIso}.` : ""}
              </p>
            </CardHeader>
            <CardContent>
              <SurgeonVendorSpendReport
                rows={surgeonVendorSpend}
                isLoading={svsLoading}
              />
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  )
}
