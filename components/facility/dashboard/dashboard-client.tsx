"use client"

import { useQuery, type QueryClient, useQueryClient } from "@tanstack/react-query"
import { useEffect } from "react"
import { queryKeys } from "@/lib/query-keys"
import {
  getDashboardKPISummary,
  type DashboardKPISummary,
} from "@/lib/actions/dashboard/kpi"
import {
  getDashboardCharts,
  type DashboardChartsPayload,
} from "@/lib/actions/dashboard/lifecycle"
import { getContractStats } from "@/lib/actions/contracts/stats"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { DashboardHero } from "./dashboard-hero"
import { DashboardLifecycleCard } from "./dashboard-lifecycle-card"
import { DashboardSpendTrendChart } from "./dashboard-spend-trend-chart"
import { DashboardTopAlerts } from "./dashboard-top-alerts"
import { DashboardBundleShortfallsCard } from "./dashboard-bundle-shortfalls-card"
import { DashboardSpendConcentrationCard } from "./dashboard-spend-concentration-card"
import { DashboardCategorySpendCard } from "./dashboard-category-spend-card"
import { DashboardSpendProjection } from "./dashboard-spend-projection"
import { formatCurrency } from "@/lib/formatting"
import { offContractSpendYTD } from "@/lib/dashboard/off-contract-spend"
import {
  REBATE_YIELD_BASIS_NOTE,
  REBATE_YIELD_TOOLTIP,
  formatRebateYield,
} from "@/lib/dashboard/rebate-yield-display"
import { Info } from "lucide-react"
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip"

export interface DashboardInitialData {
  kpiSummary: DashboardKPISummary
  charts: DashboardChartsPayload
  contractStats: ContractStats
}

export interface ContractStats {
  totalContracts: number
  totalValue: number
  totalRebates: number
}

interface DashboardClientProps {
  facilityId: string
  initialData: DashboardInitialData
  chartMonths: number
}

function seedCache(
  queryClient: QueryClient,
  facilityId: string,
  chartMonths: number,
  initial: DashboardInitialData,
): void {
  queryClient.setQueryData(
    queryKeys.dashboard.kpiSummary(facilityId),
    initial.kpiSummary,
  )
  queryClient.setQueryData(
    queryKeys.dashboard.charts(facilityId, chartMonths),
    initial.charts,
  )
  queryClient.setQueryData(
    queryKeys.dashboard.contractStats(facilityId),
    initial.contractStats,
  )
}

export function DashboardClient({
  facilityId,
  initialData,
  chartMonths,
}: DashboardClientProps) {
  const queryClient = useQueryClient()

  useEffect(() => {
    seedCache(queryClient, facilityId, chartMonths, initialData)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const kpiQuery = useQuery({
    queryKey: queryKeys.dashboard.kpiSummary(facilityId),
    queryFn: () => getDashboardKPISummary(),
    initialData: initialData.kpiSummary,
  })

  const chartsQuery = useQuery({
    queryKey: queryKeys.dashboard.charts(facilityId, chartMonths),
    queryFn: () => getDashboardCharts({ months: chartMonths }),
    initialData: initialData.charts,
  })

  const statsQuery = useQuery({
    queryKey: queryKeys.dashboard.contractStats(facilityId),
    queryFn: () => getContractStats(),
    initialData: initialData.contractStats,
  })

  const kpi = kpiQuery.data
  const charts = chartsQuery.data
  const stats = statsQuery.data

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold tracking-tight text-balance">
          Dashboard
        </h1>
        <p className="text-muted-foreground">
          Overview of your contract portfolio, spend, and alerts
        </p>
      </div>

      <DashboardHero
        totalContracts={stats.totalContracts}
        activeContracts={kpi.activeContractsCount}
        totalContractValue={kpi.totalContractValue}
        totalSpendYTD={kpi.totalSpendYTD}
        onContractSpendYTD={kpi.onContractSpendYTD}
        totalRebatesEarnedLifetime={kpi.totalRebatesEarnedLifetime}
        totalRebatesCollectedOnEarnedLifetime={kpi.totalRebatesCollectedOnEarnedLifetime}
        rebateCollectionRateLifetime={kpi.rebateCollectionRateLifetime}
        rebateSplit={kpi.rebateSplit}
        pendingAlerts={kpi.pendingAlerts}
      />

      <Tabs defaultValue="overview" className="w-full">
        <TabsList>
          <TabsTrigger value="overview">Overview</TabsTrigger>
          <TabsTrigger value="spend">Spend</TabsTrigger>
          <TabsTrigger value="alerts">Alerts</TabsTrigger>
        </TabsList>

        <TabsContent value="overview" className="mt-4 space-y-6">
          <div className="grid gap-6 lg:grid-cols-3">
            <div className="lg:col-span-2">
              <DashboardSpendTrendChart data={charts.monthlyTrend} trend={charts.spendTrend} />
            </div>
            <DashboardLifecycleCard lifecycle={charts.lifecycle} />
          </div>
        </TabsContent>

        <TabsContent value="spend" className="mt-4 space-y-6">
          <div className="grid gap-6 lg:grid-cols-3">
            <div className="lg:col-span-2">
              <DashboardSpendTrendChart data={charts.monthlyTrend} trend={charts.spendTrend} />
            </div>
            <DashboardSpendProjection projection={kpi.spendProjection} />
          </div>
          <DashboardSpendSummaryStrip kpi={kpi} />
          <DashboardCategorySpendCard facilityId={facilityId} />
          <DashboardSpendConcentrationCard facilityId={facilityId} />
        </TabsContent>

        <TabsContent value="alerts" className="mt-4 space-y-6">
          <DashboardBundleShortfallsCard facilityId={facilityId} />
          <DashboardTopAlerts
            alerts={kpi.topAlerts}
            totalUnresolved={kpi.alertSummary.totalUnresolved}
          />
        </TabsContent>
      </Tabs>
    </div>
  )
}

function DashboardSpendSummaryStrip({
  kpi,
}: {
  kpi: DashboardKPISummary
}) {
  const total = kpi.totalSpendYTD ?? 0
  const onContract = kpi.onContractSpendYTD ?? 0
  const offContract = offContractSpendYTD(kpi)
  const onContractPct = total > 0 ? (onContract / total) * 100 : 0
  const fmt = formatCurrency
  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
      <div className="rounded-lg border bg-card p-4">
        <p className="text-xs text-muted-foreground">On-contract spend (YTD)</p>
        <p className="mt-1 text-xl font-semibold tabular-nums">
          {fmt(onContract)}
        </p>
      </div>
      <div className="rounded-lg border bg-card p-4">
        <p className="text-xs text-muted-foreground">Off-contract spend (YTD)</p>
        <p className="mt-1 text-xl font-semibold tabular-nums">
          {fmt(offContract)}
        </p>
      </div>
      <div className="rounded-lg border bg-card p-4">
        <p className="text-xs text-muted-foreground">On-contract share</p>
        <p className="mt-1 text-xl font-semibold tabular-nums">
          {onContractPct.toFixed(1)}%
        </p>
      </div>
      <div className="rounded-lg border bg-card p-4">
        <p className="flex items-center gap-1 text-xs text-muted-foreground">
          Rebate yield (YTD)
          <TooltipProvider>
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  className="text-muted-foreground/70 hover:text-foreground"
                  aria-label="How is rebate yield calculated?"
                >
                  <Info className="h-3.5 w-3.5" />
                </button>
              </TooltipTrigger>
              <TooltipContent className="max-w-xs text-xs leading-relaxed">
                {REBATE_YIELD_TOOLTIP}
              </TooltipContent>
            </Tooltip>
          </TooltipProvider>
        </p>
        <p className="mt-1 text-xl font-semibold tabular-nums">
          {formatRebateYield(kpi.rebateYieldYTD)}
        </p>
        <p className="mt-1 text-[11px] text-muted-foreground">
          {REBATE_YIELD_BASIS_NOTE}
        </p>
      </div>
    </div>
  )
}
