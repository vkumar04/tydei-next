"use client"

import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ResponsiveContainer,
} from "recharts"
import type { ContractPeriodRow } from "./report-columns"

interface ReportTrendChartProps {
  data: ContractPeriodRow[]
}

export function ReportTrendChart({ data }: ReportTrendChartProps) {
  const chartData = data.map((p) => ({
    period: p.periodStart.split("T")[0],
    spend: p.totalSpend,
    rebateEarned: p.rebateEarned,
  }))

  return (
    <div className="h-[300px]">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={chartData}>
          <CartesianGrid strokeDasharray="3 3" className="stroke-muted" />
          <XAxis
            dataKey="period"
            tick={{ fontSize: 10, fill: "var(--muted-foreground)" }}
            angle={-45}
            textAnchor="end"
            height={80}
          />
          <YAxis
            tickFormatter={(value: number) => `${(value / 1000).toFixed(0)}k`}
            tick={{ fill: "var(--muted-foreground)" }}
          />
          <Tooltip
            formatter={(value) => [`$${Number(value).toLocaleString()}`, ""]}
            contentStyle={{
              backgroundColor: "var(--card)",
              border: "1px solid var(--border)",
            }}
          />
          <Legend />
          <Bar
            dataKey="spend"
            name="Monthly Spend"
            fill="var(--chart-2)"
            radius={[4, 4, 0, 0]}
          />
          <Bar
            dataKey="rebateEarned"
            name="Rebate Earned"
            fill="var(--chart-1)"
            radius={[4, 4, 0, 0]}
          />
        </BarChart>
      </ResponsiveContainer>
    </div>
  )
}
