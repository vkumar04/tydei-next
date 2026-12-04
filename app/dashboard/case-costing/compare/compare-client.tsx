"use client"

import { keyedBy } from "@/lib/utils/keyed-list"
import { useState, useMemo, Suspense } from "react"
import { useSearchParams } from "next/navigation"
import Link from "next/link"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { Label } from "@/components/ui/label"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import {
  ArrowLeft,
  TrendingUp,
  TrendingDown,
  Info,
  ArrowRightLeft,
  Calculator,
  AlertTriangle,
} from "lucide-react"
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  Legend,
  Cell,
} from "recharts"
import { useCases } from "@/hooks/use-case-costing"
import {
  estimatedCoverageSuffix,
  formatPricedMarginPct,
  pricedCoverageLabel,
  surgeonMarginShown,
  surgeonMarginWithheldNote,
} from "@/lib/case-costing/priced-margin"
import { contractedMarginNote } from "@/lib/case-costing/reimbursement-display"
import {
  aggregateSurgeonComparison,
  procedureAvgMarginPerPricedCase,
  vendorSwitchScenario,
} from "@/lib/case-costing/surgeon-comparison"
import {
  complianceBadgeVariant,
  formatCompliancePercent,
} from "@/lib/case-costing/compliance"
import { savingsOverCasesLabel } from "@/lib/case-costing/case-costing-labels"

const COLORS = [
  "#3b82f6",
  "#10b981",
  "#f59e0b",
  "#ef4444",
  "#8b5cf6",
  "#ec4899",
]

interface SurgeonCompareClientProps {
  facilityId: string
}

function CompareSurgeonsContent({ facilityId }: { facilityId: string }) {
  const searchParams = useSearchParams()
  const { data: casesData, isLoading } = useCases(facilityId, {
    pageSize: 1000,
  })
  const cases = useMemo(() => casesData?.cases ?? [], [casesData])

  const [selectedProcedure, setSelectedProcedure] = useState(
    searchParams.get("procedure") ?? ""
  )
  const [selectedSurgeons, setSelectedSurgeons] = useState<string[]>(
    searchParams.get("surgeon") ? [searchParams.get("surgeon")!] : []
  )

  const uniqueProcedures = useMemo(() => {
    const codes = new Set<string>()
    for (const c of cases) {
      if (c.primaryCptCode) codes.add(c.primaryCptCode)
    }
    return Array.from(codes).map((code) => ({ code, description: code }))
  }, [cases])

  const uniqueSurgeons = useMemo(() => {
    const map = new Map<string, string>()
    for (const c of cases) {
      const name = c.surgeonName ?? "Unknown Surgeon"
      map.set(name, name)
    }
    return Array.from(map.entries()).map(([id, name]) => ({ id, name }))
  }, [cases])

  const comparisonData = useMemo(
    () => aggregateSurgeonComparison(cases, selectedProcedure),
    [cases, selectedProcedure],
  )

  const filteredData = useMemo(() => {
    if (selectedSurgeons.length === 0) return comparisonData
    return comparisonData.filter((d) => selectedSurgeons.includes(d.surgeonId))
  }, [comparisonData, selectedSurgeons])

  const benchmark = useMemo(() => {
    if (comparisonData.length === 0) return null
    const sorted = [...comparisonData]
      .map((d) => d.avgSpendPerCase)
      .sort((a, b) => a - b)
    const sum = sorted.reduce((s, v) => s + v, 0)
    const avgSpend = sum / sorted.length
    const avgMargin = procedureAvgMarginPerPricedCase(cases, selectedProcedure)
    const p25Index = Math.floor(sorted.length * 0.25)
    const p75Index = Math.floor(sorted.length * 0.75)
    return {
      avgSpend,
      avgMargin,
      percentile25: sorted[p25Index] ?? 0,
      percentile75: sorted[p75Index] ?? 0,
    }
  }, [comparisonData, cases, selectedProcedure])

  const spendChartData = useMemo(() => {
    return filteredData.map((d) => ({
      name: d.surgeonName.replace("Dr. ", ""),
      avgSpend: d.avgSpendPerCase,
      facilityAvg: benchmark?.avgSpend ?? 0,
    }))
  }, [filteredData, benchmark])

  const marginChartData = useMemo(() => {
    return filteredData.flatMap((d) =>
      d.avgMarginPerPricedCase === null
        ? []
        : [
            {
              name: d.surgeonName.replace("Dr. ", ""),
              avgMargin: d.avgMarginPerPricedCase,
            },
          ],
    )
  }, [filteredData])

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-4">
        <Link href="/dashboard/case-costing">
          <Button variant="ghost" size="icon">
            <ArrowLeft className="h-4 w-4" />
          </Button>
        </Link>
        <div>
          <h1 className="text-2xl font-bold tracking-tight">
            Surgeon Comparison
          </h1>
          <p className="text-muted-foreground">
            Compare surgeon costs and outcomes by procedure code
          </p>
        </div>
      </div>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">
            Select Comparison Criteria
          </CardTitle>
          <CardDescription>
            Choose a procedure code and optionally select specific surgeons to
            compare
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="flex flex-wrap gap-4">
            <div className="w-[300px]">
              <Label className="text-xs text-muted-foreground">
                Procedure Code *
              </Label>
              <Select
                value={selectedProcedure}
                onValueChange={setSelectedProcedure}
              >
                <SelectTrigger>
                  <SelectValue placeholder="Select procedure" />
                </SelectTrigger>
                <SelectContent>
                  {uniqueProcedures.map((p) => (
                    <SelectItem key={p.code} value={p.code}>
                      {p.code} - {p.description}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="w-[300px]">
              <Label className="text-xs text-muted-foreground">
                Surgeons (optional)
              </Label>
              <Select
                value={selectedSurgeons[0] ?? "all"}
                onValueChange={(v) =>
                  setSelectedSurgeons(v === "all" ? [] : [v])
                }
              >
                <SelectTrigger>
                  <SelectValue placeholder="All surgeons" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Surgeons</SelectItem>
                  {uniqueSurgeons.map((s) => (
                    <SelectItem key={s.id} value={s.id}>
                      {s.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
        </CardContent>
      </Card>

      {isLoading ? (
        <div className="h-64 animate-pulse rounded-lg bg-muted" />
      ) : !selectedProcedure ? (
        <Alert>
          <Info className="h-4 w-4" />
          <AlertTitle>Select a Procedure</AlertTitle>
          <AlertDescription>
            Choose a procedure code above to compare surgeon costs and
            outcomes.
          </AlertDescription>
        </Alert>
      ) : filteredData.length === 0 ? (
        <Alert>
          <AlertTriangle className="h-4 w-4" />
          <AlertTitle>No Data Available</AlertTitle>
          <AlertDescription>
            No case data found for the selected procedure. Upload clinical case
            data to see comparisons.
          </AlertDescription>
        </Alert>
      ) : (
        <>
          {benchmark && (
            <Card className="border-blue-200 bg-blue-50/50 dark:border-blue-900 dark:bg-blue-950/20">
              <CardHeader className="pb-2">
                <CardTitle className="text-sm">
                  Facility Benchmark: {selectedProcedure}
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="grid grid-cols-4 gap-4 text-sm">
                  <div>
                    <span className="text-muted-foreground">Avg Spend:</span>
                    <span className="ml-2 font-medium">
                      ${Math.round(benchmark.avgSpend).toLocaleString()}
                    </span>
                  </div>
                  <div>
                    <span className="text-muted-foreground">
                      Avg Margin / Priced Case:
                    </span>
                    <span className="ml-2 font-medium">
                      {benchmark.avgMargin === null
                        ? "—"
                        : `$${Math.round(benchmark.avgMargin).toLocaleString()}`}
                    </span>
                  </div>
                  <div>
                    <span className="text-muted-foreground">
                      25th Percentile:
                    </span>
                    <span className="ml-2 font-medium">
                      ${Math.round(benchmark.percentile25).toLocaleString()}
                    </span>
                  </div>
                  <div>
                    <span className="text-muted-foreground">
                      75th Percentile:
                    </span>
                    <span className="ml-2 font-medium">
                      ${Math.round(benchmark.percentile75).toLocaleString()}
                    </span>
                  </div>
                </div>
              </CardContent>
            </Card>
          )}

          <Card>
            <CardHeader>
              <CardTitle>Surgeon Performance Comparison</CardTitle>
              <CardDescription>
                Average metrics per case for {selectedProcedure}
              </CardDescription>
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Surgeon</TableHead>
                    <TableHead className="text-center">Cases</TableHead>
                    <TableHead className="text-right">
                      Avg Spend/Case
                    </TableHead>
                    <TableHead className="text-right">
                      Avg Margin/Priced Case
                    </TableHead>
                    <TableHead className="text-right">Margin %</TableHead>
                    <TableHead className="text-right">
                      Contract Compliance
                    </TableHead>
                    <TableHead>vs Benchmark</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filteredData.map((surgeon, idx) => {
                    const aboveBenchmark =
                      benchmark &&
                      surgeon.avgSpendPerCase > benchmark.percentile75
                    const belowBenchmark =
                      benchmark &&
                      surgeon.avgSpendPerCase < benchmark.percentile25

                    return (
                      <TableRow key={surgeon.surgeonId}>
                        <TableCell>
                          <div className="flex items-center gap-2">
                            <div
                              className="w-3 h-3 rounded-full"
                              style={{
                                backgroundColor: COLORS[idx % COLORS.length],
                              }}
                            />
                            <span className="font-medium">
                              {surgeon.surgeonName}
                            </span>
                          </div>
                        </TableCell>
                        <TableCell className="text-center">
                          {surgeon.totalCases}
                        </TableCell>
                        <TableCell className="text-right">
                          $
                          {Math.round(
                            surgeon.avgSpendPerCase
                          ).toLocaleString()}
                        </TableCell>
                        <TableCell className="text-right text-green-600">
                          {surgeon.avgMarginPerPricedCase === null
                            ? "—"
                            : `$${Math.round(
                                surgeon.avgMarginPerPricedCase
                              ).toLocaleString()}`}
                        </TableCell>
                        <TableCell className="text-right">
                          <div>{formatPricedMarginPct(surgeon.marginPercent)}</div>
                          <div className="text-xs text-muted-foreground">
                            {pricedCoverageLabel(
                              surgeon.pricedCases,
                              surgeon.totalCases
                            )}
                            {estimatedCoverageSuffix(surgeon.estimatedCases)}
                          </div>
                          {surgeonMarginWithheldNote(surgeon.pricedCases) && (
                            <div className="text-xs text-muted-foreground">
                              {surgeonMarginWithheldNote(surgeon.pricedCases)}
                            </div>
                          )}
                          {surgeon.estimatedCases > 0 && surgeonMarginShown(surgeon.pricedCases) && (
                            <div className="text-xs text-muted-foreground">
                              {contractedMarginNote({
                                contractedMarginPct: surgeon.contractedMarginPercent,
                                estimatedCaseCount: surgeon.estimatedCases,
                              })}
                            </div>
                          )}
                        </TableCell>
                        <TableCell className="text-right">
                          {surgeon.contractComplianceRate === null ? (
                            <span
                              className="text-muted-foreground"
                              title="No case supply spend to measure"
                            >
                              {formatCompliancePercent(null)}
                            </span>
                          ) : (
                            <Badge
                              variant={complianceBadgeVariant(
                                surgeon.contractComplianceRate,
                              )}
                            >
                              {formatCompliancePercent(surgeon.contractComplianceRate)}
                            </Badge>
                          )}
                        </TableCell>
                        <TableCell>
                          {aboveBenchmark && (
                            <Badge variant="destructive" className="gap-1">
                              <TrendingUp className="h-3 w-3" />
                              Above 75th
                            </Badge>
                          )}
                          {belowBenchmark && (
                            <Badge
                              variant="default"
                              className="gap-1 bg-green-600"
                            >
                              <TrendingDown className="h-3 w-3" />
                              Below 25th
                            </Badge>
                          )}
                          {!aboveBenchmark && !belowBenchmark && benchmark && (
                            <Badge variant="secondary">Average</Badge>
                          )}
                        </TableCell>
                      </TableRow>
                    )
                  })}
                </TableBody>
              </Table>
            </CardContent>
          </Card>

          <div className="grid gap-6 md:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle className="text-base">
                  Average Spend per Case
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="h-[300px]">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={spendChartData} layout="vertical">
                      <CartesianGrid
                        strokeDasharray="3 3"
                        horizontal={true}
                        vertical={false}
                      />
                      <XAxis
                        type="number"
                        tickFormatter={(v) => `$${(v / 1000).toFixed(1)}K`}
                      />
                      <YAxis type="category" dataKey="name" width={100} />
                      <Tooltip
                        formatter={(value) =>
                          `$${Number(value).toLocaleString()}`
                        }
                      />
                      <Legend />
                      <Bar
                        dataKey="avgSpend"
                        name="Surgeon Avg"
                        fill="#3b82f6"
                        radius={[0, 4, 4, 0]}
                      >
                        {keyedBy(spendChartData, (d) => d.name).map(({ key }, idx) => (
                          <Cell
                            key={key}
                            fill={COLORS[idx % COLORS.length]}
                          />
                        ))}
                      </Bar>
                      {benchmark && (
                        <Bar
                          dataKey="facilityAvg"
                          name="Facility Avg"
                          fill="#94a3b8"
                          radius={[0, 4, 4, 0]}
                        />
                      )}
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="text-base">
                  Average Margin per Priced Case
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="h-[300px]">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={marginChartData} layout="vertical">
                      <CartesianGrid
                        strokeDasharray="3 3"
                        horizontal={true}
                        vertical={false}
                      />
                      <XAxis
                        type="number"
                        tickFormatter={(v) => `$${(v / 1000).toFixed(1)}K`}
                      />
                      <YAxis type="category" dataKey="name" width={100} />
                      <Tooltip
                        formatter={(value) =>
                          `$${Number(value).toLocaleString()}`
                        }
                      />
                      <Bar
                        dataKey="avgMargin"
                        name="Avg Margin"
                        fill="#10b981"
                        radius={[0, 4, 4, 0]}
                      >
                        {keyedBy(marginChartData, (d) => d.name).map(({ key }, idx) => (
                          <Cell
                            key={key}
                            fill={COLORS[idx % COLORS.length]}
                          />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </CardContent>
            </Card>
          </div>

          {filteredData.length >= 2 && (
            <Card className="border-amber-200 bg-amber-50/50 dark:border-amber-900 dark:bg-amber-950/20">
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Calculator className="h-5 w-5" />
                  What-If Analysis: Vendor Switch Scenario
                </CardTitle>
                <CardDescription>
                  See potential savings if a surgeon switched to a different
                  vendor contract
                </CardDescription>
              </CardHeader>
              <CardContent>
                <div className="space-y-4">
                  {filteredData.slice(0, -1).map((surgeon, idx) => {
                    const nextSurgeon = filteredData[idx + 1]
                    if (!nextSurgeon) return null
                    const scenario = vendorSwitchScenario(surgeon, nextSurgeon)
                    if (scenario.spendDiff <= 0) return null

                    return (
                      <div
                        key={surgeon.surgeonId}
                        className="p-4 rounded-lg border bg-card"
                      >
                        <div className="flex items-center gap-4 mb-3">
                          <Badge variant="outline">
                            {surgeon.surgeonName}
                          </Badge>
                          <ArrowRightLeft className="h-4 w-4 text-muted-foreground" />
                          <Badge variant="outline">
                            {nextSurgeon.surgeonName}
                          </Badge>
                        </div>
                        <div className="grid grid-cols-3 gap-4 text-sm">
                          <div>
                            <span className="text-muted-foreground">
                              Spend Reduction/Case:
                            </span>
                            <p className="font-medium text-green-600">
                              $
                              {Math.round(
                                scenario.spendDiff
                              ).toLocaleString()}
                            </p>
                          </div>
                          <div>
                            <span className="text-muted-foreground">
                              {savingsOverCasesLabel(surgeon.totalCases)}
                            </span>
                            <p className="font-medium text-green-600">
                              $
                              {Math.round(
                                scenario.savingsOverCases
                              ).toLocaleString()}
                            </p>
                          </div>
                          <div>
                            <span className="text-muted-foreground">
                              Margin Improvement:
                            </span>
                            <p
                              className={
                                scenario.marginImprovement === null
                                  ? "font-medium text-muted-foreground"
                                  : scenario.marginImprovement >= 0
                                    ? "font-medium text-green-600 dark:text-green-400"
                                    : "font-medium text-red-600 dark:text-red-400"
                              }
                            >
                              {scenario.marginImprovement === null
                                ? "— (no priced cases)"
                                : `${scenario.marginImprovement >= 0 ? "+" : ""}${scenario.marginImprovement.toFixed(1)} pts`}
                            </p>
                          </div>
                        </div>
                      </div>
                    )
                  })}
                </div>
              </CardContent>
            </Card>
          )}
        </>
      )}
    </div>
  )
}

export function SurgeonCompareClient({ facilityId }: SurgeonCompareClientProps) {
  return (
    <Suspense
      fallback={
        <div className="space-y-6">
          <div className="h-8 w-64 animate-pulse bg-muted rounded" />
          <div className="h-96 animate-pulse bg-muted rounded-lg" />
        </div>
      }
    >
      <CompareSurgeonsContent facilityId={facilityId} />
    </Suspense>
  )
}
