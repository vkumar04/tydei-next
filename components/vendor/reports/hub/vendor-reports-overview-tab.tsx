"use client"

import { useMemo } from "react"
import { useQuery } from "@tanstack/react-query"
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip as RechartsTooltip,
  Legend,
  ResponsiveContainer,
  PieChart,
  Pie,
  Cell,
} from "recharts"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Skeleton } from "@/components/ui/skeleton"
import { formatCurrency } from "@/lib/formatting"
import { vendorReportsQueries } from "../vendor-reports-queries"
import { StatCard } from "@/components/shared/stats/stat-card"
import { RebateCapitalBreakdown } from "@/components/shared/stats/rebate-capital-breakdown"
import { VENDOR_CAPITAL_SPLIT_NOTE } from "@/lib/vendor/contract-header-labels"
import type { ReportsDateRange, VendorReportsContract } from "./vendor-reports-types"

export interface VendorReportsOverviewTabProps {
  vendorId: string
  dateRange: ReportsDateRange
  facilityId: string
  selectedContract: VendorReportsContract | null
}

const LIFECYCLE_COLORS: Record<string, string> = {
  Active: "#22c55e",
  Expiring: "#eab308",
  Expired: "#ef4444",
  Other: "#94a3b8",
}

export function VendorReportsOverviewTab({
  vendorId,
  dateRange,
  facilityId,
  selectedContract,
}: VendorReportsOverviewTabProps) {
  const { data, isLoading } = useQuery(
    vendorReportsQueries.overview(
      vendorId,
      facilityId,
      dateRange,
      selectedContract?.id ?? "all",
    ),
  )

  const pieData = useMemo(() => {
    if (!data) return []
    return [
      { name: "Active", value: data.lifecycle.active },
      { name: "Expiring", value: data.lifecycle.expiring },
      { name: "Expired", value: data.lifecycle.expired },
      { name: "Other", value: data.lifecycle.other },
    ].filter((d) => d.value > 0)
  }, [data])

  if (isLoading || !data) {
    return <Skeleton className="h-[500px] rounded-xl" />
  }

  return (
    <div className="space-y-6">
      {selectedContract && (
        <p className="text-sm text-muted-foreground" data-testid="vendor-overview-contract-scope">
          {selectedContract.isPrimary
            ? `Showing ${selectedContract.name} only. Spend is contract-tagged purchases.`
            : `Financial totals are shown only for contracts where you are the primary vendor. ${selectedContract.name} is led by ${selectedContract.vendorName}.`}
        </p>
      )}
      <div className="grid gap-4 md:grid-cols-3">
        <StatCard
          label="Total Contracts"
          value={String(data.stats.totalContracts)}
        />
        <StatCard
          label="Total Contract Value"
          value={formatCurrency(data.stats.totalValue)}
        />
        <StatCard
          label="Total Rebates (cash + capital)"
          value={formatCurrency(data.stats.totalRebates)}
          accent="text-green-600 dark:text-green-400"
        />
      </div>

      <RebateCapitalBreakdown
        columns={[{ key: "earned", label: "Earned", split: data.stats.rebateSplit }]}
        note={VENDOR_CAPITAL_SPLIT_NOTE}
      />

      <div className="grid gap-6 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Contract Lifecycle</CardTitle>
          </CardHeader>
          <CardContent>
            {pieData.length === 0 ? (
              <p className="text-sm text-muted-foreground py-12 text-center">
                No contracts in scope.
              </p>
            ) : (
              <div className="h-[260px]">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={pieData}
                      cx="50%"
                      cy="50%"
                      innerRadius={60}
                      outerRadius={100}
                      paddingAngle={4}
                      dataKey="value"
                      label={({ name, value }: { name?: string; value?: number }) =>
                        `${name ?? ""}: ${value ?? 0}`
                      }
                    >
                      {pieData.map((entry) => (
                        <Cell
                          key={entry.name}
                          fill={LIFECYCLE_COLORS[entry.name] ?? "#6b7280"}
                        />
                      ))}
                    </Pie>
                    <RechartsTooltip />
                    <Legend />
                  </PieChart>
                </ResponsiveContainer>
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Monthly Spend &amp; Rebate</CardTitle>
          </CardHeader>
          <CardContent>
            {data.monthlyTrend.length === 0 ? (
              <p className="text-sm text-muted-foreground py-12 text-center">
                No spend or rebates in the selected range.
              </p>
            ) : (
              <div className="h-[260px]">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={data.monthlyTrend}>
                    <CartesianGrid
                      strokeDasharray="3 3"
                      className="stroke-muted"
                    />
                    <XAxis
                      dataKey="month"
                      tick={{ fill: "var(--muted-foreground)", fontSize: 11 }}
                    />
                    <YAxis
                      tickFormatter={(v: number) =>
                        `$${(v / 1000).toFixed(0)}k`
                      }
                      tick={{ fill: "var(--muted-foreground)" }}
                    />
                    <RechartsTooltip
                      formatter={(value) => [
                        `$${Number(value).toLocaleString()}`,
                        "",
                      ]}
                      contentStyle={{
                        backgroundColor: "var(--card)",
                        border: "1px solid var(--border)",
                      }}
                    />
                    <Legend />
                    <Bar
                      dataKey="spend"
                      name="Spend"
                      fill="var(--chart-2)"
                      radius={[4, 4, 0, 0]}
                    />
                    <Bar
                      dataKey="rebate"
                      name="Rebate"
                      fill="var(--chart-1)"
                      radius={[4, 4, 0, 0]}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  )
}
