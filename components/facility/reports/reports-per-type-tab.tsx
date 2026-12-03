"use client"

import { OutstandingAmount } from "@/components/contracts/outstanding-amount"
import { useMemo } from "react"
import { useQuery } from "@tanstack/react-query"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Skeleton } from "@/components/ui/skeleton"
import { formatCurrency, formatDateRange } from "@/lib/formatting"
import { queryKeys } from "@/lib/query-keys"
import { getReportData } from "@/lib/actions/reports"
import { ReportContractHeader } from "./report-contract-header"
import { ReportPeriodTable } from "./report-period-table"
import { ReportTrendChart } from "./report-trend-chart"
import type { ContractPeriodRow } from "./report-columns"
import type { ReportsDateRange, ReportsContract } from "./reports-types"
import { displayContractNumber } from "@/lib/contracts/contract-number"

export type PerTypeTab =
  | "usage"
  | "capital"
  | "service"
  | "tie_in"
  | "grouped"
  | "pricing"

export interface ReportsPerTypeTabProps {
  tab: PerTypeTab
  facilityId: string
  dateRange: ReportsDateRange
  selectedContract: ReportsContract | null
  vendorId?: string
}

const TAB_TO_SERVER_TYPE: Record<
  PerTypeTab,
  "usage" | "service" | "capital" | "tie_in" | "grouped"
> = {
  usage: "usage",
  capital: "capital",
  service: "service",
  tie_in: "tie_in",
  grouped: "grouped",
  pricing: "usage",
}

const TAB_TITLE: Record<PerTypeTab, string> = {
  usage: "Usage Contract Performance",
  capital: "Capital Contract Performance",
  service: "Service Contract Performance",
  tie_in: "Tie-In Contract Performance",
  grouped: "Grouped Contract Performance",
  pricing: "Pricing-Only Contract Performance",
}

interface ContractRow {
  id: string
  name: string
  contractNumber: string | null
  vendor: string
  vendorId: string
  contractType: string
  effectiveDate: string
  expirationDate: string
  totalValue: number
  rebateEarnedCanonical: number
  rebateCollectedCanonical: number
  rebateOutstandingCanonical: number
  marginCanonical: number
  capitalCost?: number | null
  capitalPaidToDate?: number | null
  capitalRemainingBalance?: number | null
  periods: ContractPeriodRow[]
}

const TAB_TO_DETAIL_TYPE: Record<PerTypeTab, string> = {
  usage: "usage",
  capital: "capital",
  service: "service",
  tie_in: "tie_in",
  grouped: "grouped",
  pricing: "usage",
}

const DETAIL_METRIC = "totalSpend" as const

interface ContractAggregate {
  id: string
  name: string
  vendor: string
  totalValue: number
  spend: number
  volume: number
  rebateEarned: number
  rebateCollected: number
  rebateOutstanding: number
  paymentExpected: number
  paymentActual: number
  periodCount: number
}

export function ReportsPerTypeTab({
  tab,
  facilityId,
  dateRange,
  selectedContract,
  vendorId = "all",
}: ReportsPerTypeTabProps) {
  const serverType = TAB_TO_SERVER_TYPE[tab]

  const { data, isLoading } = useQuery({
    queryKey: queryKeys.reports.data(facilityId, serverType, dateRange),
    queryFn: () =>
      getReportData({
        facilityId,
        reportType: serverType,
        dateFrom: dateRange.from,
        dateTo: dateRange.to,
      }),
  })

  const facilityName = (data?.facilityName as string | undefined) ?? ""

  const contracts = useMemo<ContractRow[]>(() => {
    const rows = (data?.contracts ?? []) as ContractRow[]
    if (selectedContract) return rows.filter((c) => c.id === selectedContract.id)
    if (vendorId === "all") return rows
    return rows.filter((c) => c.vendorId === vendorId)
  }, [data, selectedContract, vendorId])

  const drillDownContract = useMemo<ContractRow | null>(() => {
    if (!selectedContract) return null
    return contracts.find((c) => c.id === selectedContract.id) ?? null
  }, [contracts, selectedContract])

  const aggregates = useMemo<ContractAggregate[]>(() => {
    return contracts.map((c) => {
      const periods = c.periods
      return {
        id: c.id,
        name: c.name,
        vendor: c.vendor,
        totalValue: c.totalValue,
        spend: periods.reduce((s, p) => s + p.totalSpend, 0),
        volume: periods.reduce((s, p) => s + p.totalVolume, 0),
        rebateEarned: c.rebateEarnedCanonical,
        rebateCollected: c.rebateCollectedCanonical,
        rebateOutstanding: c.rebateOutstandingCanonical,
        paymentExpected: periods.reduce((s, p) => s + p.paymentExpected, 0),
        paymentActual: periods.reduce((s, p) => s + p.paymentActual, 0),
        periodCount: periods.length,
      }
    })
  }, [contracts])

  if (isLoading) {
    return <Skeleton className="h-[420px] rounded-xl" />
  }

  if (aggregates.length === 0) {
    return (
      <Card>
        <CardContent className="py-16 text-center text-sm text-muted-foreground">
          No contracts in this category for the selected range.
        </CardContent>
      </Card>
    )
  }

  if (drillDownContract) {
    const detailType = TAB_TO_DETAIL_TYPE[tab]
    return (
      <div>
        <ReportContractHeader
          facilityName={facilityName}
          contractId={displayContractNumber(drillDownContract) ?? "—"}
          contractType={drillDownContract.contractType}
          effectiveDate={drillDownContract.effectiveDate}
          expirationDate={drillDownContract.expirationDate}
          totalValue={drillDownContract.totalValue}
          margin={drillDownContract.marginCanonical}
          capitalPaidToDate={drillDownContract.capitalPaidToDate}
          capitalRemainingBalance={drillDownContract.capitalRemainingBalance}
          dateFrom={dateRange.from}
          dateTo={dateRange.to}
        />
        <Card>
          <CardHeader>
            <CardTitle>{drillDownContract.name}</CardTitle>
            <CardDescription>{drillDownContract.vendor}</CardDescription>
          </CardHeader>
          <CardContent>
            <ReportPeriodTable
              periods={drillDownContract.periods}
              reportType={detailType}
              canonicalTotals={{
                rebateEarned: drillDownContract.rebateEarnedCanonical,
                rebateCollected: drillDownContract.rebateCollectedCanonical,
              }}
              capitalRemainingBalance={drillDownContract.capitalRemainingBalance}
            />
            <div className="mt-6">
              <ReportTrendChart
                data={drillDownContract.periods}
                metric={DETAIL_METRIC}
                reportType={detailType}
              />
            </div>
          </CardContent>
        </Card>
      </div>
    )
  }

  return (
    <Card>
      <CardHeader>
        <div className="flex items-center justify-between">
          <div>
            <CardTitle>{TAB_TITLE[tab]}</CardTitle>
            <CardDescription>
              {formatDateRange(dateRange.from, dateRange.to)}
            </CardDescription>
          </div>
          <Badge variant="outline">{aggregates.length} contracts</Badge>
        </div>
      </CardHeader>
      <CardContent>
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full text-sm">
            <thead className="bg-muted/50">
              <tr>
                <th className="px-4 py-3 text-left font-medium">Contract</th>
                <th className="px-4 py-3 text-left font-medium">Vendor</th>
                {renderHeaders(tab)}
              </tr>
            </thead>
            <tbody>
              {aggregates.map((row) => (
                <tr key={row.id} className="border-t">
                  <td className="px-4 py-3 font-medium">{row.name}</td>
                  <td className="px-4 py-3">{row.vendor}</td>
                  {renderCells(tab, row)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </CardContent>
    </Card>
  )
}

function renderHeaders(tab: PerTypeTab) {
  switch (tab) {
    case "usage":
      return (
        <>
          <th className="px-4 py-3 text-right font-medium">Spend</th>
          <th className="px-4 py-3 text-right font-medium">Volume</th>
          <th
            className="px-4 py-3 text-right font-medium"
            title="Rebates whose pay period ended within the selected range"
          >
            Earned in Range
          </th>
          <th
            className="px-4 py-3 text-right font-medium"
            title="Collected so far on the rebates earned in the selected range"
          >
            Collected on Those Rebates
          </th>
          <th
            className="px-4 py-3 text-right font-medium"
            title="Earned in range minus collected on those rebates"
          >
            Uncollected
          </th>
        </>
      )
    case "capital":
      return (
        <>
          <th className="px-4 py-3 text-right font-medium">Contract Value</th>
          <th className="px-4 py-3 text-right font-medium">Payment Expected</th>
          <th className="px-4 py-3 text-right font-medium">Payment Actual</th>
          <th className="px-4 py-3 text-right font-medium">Variance</th>
        </>
      )
    case "service":
      return (
        <>
          <th className="px-4 py-3 text-right font-medium">Payment Expected</th>
          <th className="px-4 py-3 text-right font-medium">Payment Actual</th>
          <th className="px-4 py-3 text-right font-medium">Variance</th>
        </>
      )
    case "tie_in":
      return (
        <>
          <th className="px-4 py-3 text-right font-medium">Spend</th>
          <th className="px-4 py-3 text-right font-medium">Volume</th>
          <th className="px-4 py-3 text-right font-medium">Rebate Earned</th>
          <th className="px-4 py-3 text-right font-medium">Payment Actual</th>
        </>
      )
    case "grouped":
      return (
        <>
          <th className="px-4 py-3 text-right font-medium">Periods</th>
          <th className="px-4 py-3 text-right font-medium">Total Spend</th>
          <th className="px-4 py-3 text-right font-medium">Rebate Earned</th>
        </>
      )
    case "pricing":
      return (
        <>
          <th className="px-4 py-3 text-right font-medium">Spend</th>
          <th className="px-4 py-3 text-right font-medium">Contract Value</th>
          <th className="px-4 py-3 text-right font-medium">Variance</th>
        </>
      )
  }
}

function renderCells(tab: PerTypeTab, row: ContractAggregate) {
  switch (tab) {
    case "usage": {
      return (
        <>
          <td className="px-4 py-3 text-right">{formatCurrency(row.spend)}</td>
          <td className="px-4 py-3 text-right">
            {row.volume.toLocaleString()}
          </td>
          <td className="px-4 py-3 text-right">
            {formatCurrency(row.rebateEarned)}
          </td>
          <td className="px-4 py-3 text-right">
            {formatCurrency(row.rebateCollected)}
          </td>
          <td className="px-4 py-3 text-right">
            <OutstandingAmount amount={row.rebateOutstanding} />
          </td>
        </>
      )
    }
    case "capital": {
      const variance = row.paymentActual - row.paymentExpected
      return (
        <>
          <td className="px-4 py-3 text-right">
            {formatCurrency(row.totalValue)}
          </td>
          <td className="px-4 py-3 text-right">
            {formatCurrency(row.paymentExpected)}
          </td>
          <td className="px-4 py-3 text-right">
            {formatCurrency(row.paymentActual)}
          </td>
          <td className="px-4 py-3 text-right">{formatCurrency(variance)}</td>
        </>
      )
    }
    case "service": {
      const variance = row.paymentActual - row.paymentExpected
      return (
        <>
          <td className="px-4 py-3 text-right">
            {formatCurrency(row.paymentExpected)}
          </td>
          <td className="px-4 py-3 text-right">
            {formatCurrency(row.paymentActual)}
          </td>
          <td className="px-4 py-3 text-right">{formatCurrency(variance)}</td>
        </>
      )
    }
    case "tie_in":
      return (
        <>
          <td className="px-4 py-3 text-right">{formatCurrency(row.spend)}</td>
          <td className="px-4 py-3 text-right">
            {row.volume.toLocaleString()}
          </td>
          <td className="px-4 py-3 text-right">
            {formatCurrency(row.rebateEarned)}
          </td>
          <td className="px-4 py-3 text-right">
            {formatCurrency(row.paymentActual)}
          </td>
        </>
      )
    case "grouped":
      return (
        <>
          <td className="px-4 py-3 text-right">{row.periodCount}</td>
          <td className="px-4 py-3 text-right">{formatCurrency(row.spend)}</td>
          <td className="px-4 py-3 text-right">
            {formatCurrency(row.rebateEarned)}
          </td>
        </>
      )
    case "pricing": {
      const variance = row.spend - row.totalValue
      return (
        <>
          <td className="px-4 py-3 text-right">{formatCurrency(row.spend)}</td>
          <td className="px-4 py-3 text-right">
            {formatCurrency(row.totalValue)}
          </td>
          <td className="px-4 py-3 text-right">{formatCurrency(variance)}</td>
        </>
      )
    }
  }
}
