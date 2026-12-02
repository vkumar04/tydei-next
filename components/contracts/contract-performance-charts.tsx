"use client"
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card"
import { AreaChart, Area, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid, Legend, Label } from "recharts"
import { useQuery } from "@tanstack/react-query"
import { ChartFrame } from "@/components/contracts/chart-frame"
import { getContractPerformanceHistory } from "@/lib/actions/contracts/performance-history"
import { queryKeys } from "@/lib/query-keys"
import { formatCompactCurrency, formatCurrency } from "@/lib/formatting"

const formatAxisCurrency = (n: number) => formatCompactCurrency(n)

const formatTooltipCurrency = (n: number) => formatCurrency(n)

export function ContractPerformanceCharts({
  contractId,
  fetcher = getContractPerformanceHistory,
}: {
  contractId: string
  fetcher?: typeof getContractPerformanceHistory
}) {
  const { data, isLoading } = useQuery({
    queryKey: queryKeys.contracts.perfHistory(contractId),
    queryFn: () => fetcher(contractId),
  })
  if (isLoading || !data) return <div className="h-72 animate-pulse rounded-md bg-muted" />
  const peakMonth = data.monthly.reduce(
    (peak, row) => (row.spend > peak.spend ? row : peak),
    { month: "", spend: 0 },
  )
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <Card>
        <CardHeader>
          <CardTitle>Monthly Spend</CardTitle>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Monthly spend on this contract (last {data.monthly.length}{" "}
            {data.monthly.length === 1 ? "month" : "months"}). Axis is USD.
          </p>
        </CardHeader>
        <CardContent className="h-72">
          <ChartFrame>
          {({ width, height }) => (
            <AreaChart width={width} height={height} data={data.monthly} margin={{ left: 8, right: 8, top: 8, bottom: 24 }}>
              <CartesianGrid strokeDasharray="3 3" />
              <XAxis dataKey="month">
                <Label value="Month" position="insideBottom" offset={-12} style={{ fill: "var(--muted-foreground)", fontSize: 11 }} />
              </XAxis>
              <YAxis width={80} tickFormatter={formatAxisCurrency}>
                <Label value="Spend (USD)" angle={-90} position="insideLeft" style={{ fill: "var(--muted-foreground)", fontSize: 11, textAnchor: "middle" }} />
              </YAxis>
              <Tooltip
                formatter={(value) => [
                  formatTooltipCurrency(Number(value) || 0),
                  "Spend (this contract only)",
                ]}
                labelFormatter={(label) => {
                  const s = typeof label === "string" ? label : String(label ?? "")
                  return s === peakMonth.month
                    ? `${s} — peak month in view`
                    : s
                }}
              />
              <Area type="monotone" dataKey="spend" name="Spend" stroke="var(--chart-1)" fill="color-mix(in oklch, var(--chart-1) 20%, transparent)" />
            </AreaChart>
          )}
          </ChartFrame>
        </CardContent>
      </Card>
      <Card>
        <CardHeader><CardTitle>Rebate by Quarter</CardTitle></CardHeader>
        <CardContent className="h-72">
          {data.quarterly.length === 0 ? (
            <div className="flex h-full items-center justify-center text-center text-sm text-muted-foreground">
              No rebate data yet for this contract. Earned rebates appear
              once a pay period closes; collected rebates appear once a
              collection date is recorded.
            </div>
          ) : (
            <ChartFrame>
            {({ width, height }) => (
              <BarChart width={width} height={height} data={data.quarterly}>
                <CartesianGrid strokeDasharray="3 3" />
                <XAxis dataKey="quarter" />
                <YAxis width={80} tickFormatter={formatAxisCurrency} />
                <Tooltip />
                <Legend />
                <Bar dataKey="rebateEarned" fill="var(--chart-2)" name="Earned" />
                <Bar dataKey="rebateCollected" fill="var(--chart-1)" name="Collected" />
              </BarChart>
            )}
            </ChartFrame>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
