"use client"

import { useMemo, useState } from "react"
import { keepPreviousData, useQuery } from "@tanstack/react-query"
import { PERIOD_RANGE_LABELS, type PeriodRange } from "@/lib/dates/period-range"
import { summarizeVendorPerformance } from "@/lib/vendor/performance-summary"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import {
  DEFAULT_PERFORMANCE_RANGE,
  vendorPerformanceQueries,
} from "./performance-queries"
import { PerformanceHero } from "./performance-hero"
import { PerformanceControlBar } from "./performance-control-bar"
import { PerformanceOverviewTab } from "./performance-overview-tab"
import { VendorCustomerConcentrationCard } from "./vendor-customer-concentration-card"
import { VendorTieInMembershipsCard } from "./vendor-tie-in-memberships-card"
import { PerformanceContractsTab } from "./performance-contracts-tab"
import { PerformanceRebatesTab } from "./performance-rebates-tab"
import { PerformanceCategoriesTab } from "./performance-categories-tab"
import type {
  ContractPerf,
  ContractPerfTier,
  PerformanceRadarPoint,
} from "./performance-types"
import { aggregateTiersByName } from "@/lib/vendor/performance-tiers"

interface PerformanceClientProps {
  vendorId: string
}

export function PerformanceClient({ vendorId }: PerformanceClientProps) {
  const [timeRange, setTimeRange] = useState<PeriodRange>(DEFAULT_PERFORMANCE_RANGE)
  const [rebateContractFilter, setRebateContractFilter] = useState("all")
  const [rebateFacilityFilter, setRebateFacilityFilter] = useState("all")

  const { data: perfData, isLoading: perfLoading } = useQuery(
    vendorPerformanceQueries.performance(vendorId),
  )
  const { data: contractRows, isLoading: contractRowsLoading } = useQuery({
    ...vendorPerformanceQueries.contracts(vendorId, timeRange),
    placeholderData: keepPreviousData,
  })
  const { data: monthlyTrend, isLoading: trendLoading } = useQuery(
    vendorPerformanceQueries.monthlyTrend(vendorId),
  )
  const { data: categories, isLoading: categoriesLoading } = useQuery(
    vendorPerformanceQueries.categories(vendorId),
  )
  const { data: tierRows, isLoading: tiersLoading } = useQuery(
    vendorPerformanceQueries.tiers(vendorId),
  )

  const contractPerformance: ContractPerf[] = useMemo(() => {
    if (!Array.isArray(contractRows)) return []
    return contractRows.map((c) => {
      const tiersForContract = (tierRows ?? []).filter(
        (t) => t.contractId === c.id,
      )
      return {
        id: c.id,
        name: c.name,
        facility: c.facility,
        targetSpend: c.targetSpend,
        actualSpend: c.actualSpend,
        targetVolume: 0,
        actualVolume: 0,
        rebateRate: c.rebateRate,
        rebateEarned: c.rebateEarned,
        rateBasisSpend: c.rateBasisSpend,
        rateBasisEarned: c.rateBasisEarned,
        compliance: c.compliance,
        status: c.status,
        rebateTiers: tiersForContract.map((t) => ({
          tier: t.tier,
          threshold: t.threshold,
          current: t.current,
          rebateRate: t.rebateRate,
          achieved: t.achieved,
        })),
      }
    })
  }, [contractRows, tierRows])

  const performanceRadar = useMemo<PerformanceRadarPoint[]>(() => {
    if (!perfData) return []
    return [
      {
        metric: "Spend Compliance",
        value:
          perfData.compliance == null
            ? null
            : Math.min(perfData.compliance, 100),
        fullMark: 100,
      },
      {
        metric: "On-Time Delivery",
        value: perfData.delivery ?? null,
        fullMark: 100,
      },
      {
        metric: "Quality Score",
        value: perfData.quality ?? null,
        fullMark: 100,
      },
      {
        metric: "Pricing",
        value: perfData.pricing ?? null,
        fullMark: 100,
      },
      {
        metric: "Response Time",
        value: perfData.responsiveness ?? null,
        fullMark: 100,
      },
    ]
  }, [perfData])

  const uniqueFacilities = useMemo(
    () => Array.from(new Set(contractPerformance.map((c) => c.facility))),
    [contractPerformance],
  )

  const filteredContracts = useMemo(
    () =>
      contractPerformance.filter((c) => {
        if (rebateContractFilter !== "all" && c.id !== rebateContractFilter) return false
        if (rebateFacilityFilter !== "all" && c.facility !== rebateFacilityFilter) return false
        return true
      }),
    [contractPerformance, rebateContractFilter, rebateFacilityFilter],
  )

  const displayedRebateTiers = useMemo<ContractPerfTier[]>(() => {
    if (!Array.isArray(tierRows) || tierRows.length === 0) return []
    if (rebateContractFilter !== "all") {
      const contract = contractPerformance.find((c) => c.id === rebateContractFilter)
      return contract?.rebateTiers ?? []
    }
    if (rebateFacilityFilter !== "all") {
      const facilityContracts = contractPerformance.filter(
        (c) => c.facility === rebateFacilityFilter,
      )
      if (facilityContracts.length === 1) {
        return facilityContracts[0].rebateTiers
      }
      return aggregateTiersByName(
        facilityContracts.flatMap((c) => c.rebateTiers),
      )
    }
    return aggregateTiersByName(
      contractPerformance.flatMap((c) => c.rebateTiers),
    )
  }, [tierRows, contractPerformance, rebateContractFilter, rebateFacilityFilter])

  const summary = useMemo(
    () => summarizeVendorPerformance(contractPerformance),
    [contractPerformance],
  )
  const rangeLabel = PERIOD_RANGE_LABELS[timeRange]
  const avgCompliance =
    contractPerformance.length > 0
      ? contractPerformance.reduce((sum, c) => sum + c.compliance, 0) / contractPerformance.length
      : 0
  const contractsAtRisk = contractPerformance.filter((c) => c.status === "at-risk").length
  const contractsExceeding = contractPerformance.filter((c) => c.status === "exceeding").length

  const handleClearFilters = () => {
    setRebateContractFilter("all")
    setRebateFacilityFilter("all")
  }

  const isLoading =
    perfLoading || contractRowsLoading || trendLoading || categoriesLoading || tiersLoading

  return (
    <div className="flex flex-col gap-6">
      <PerformanceHero
        rangeLabel={rangeLabel}
        totalActualSpend={summary.totalActualSpend}
        totalTargetSpend={summary.totalTargetSpend}
        totalRebatesEarned={summary.totalRebatesEarned}
        effectiveRatePct={summary.effectiveRatePct}
        avgCompliance={avgCompliance}
        contractsExceeding={contractsExceeding}
        contractsAtRisk={contractsAtRisk}
        contractCount={contractPerformance.length}
        facilityCount={uniqueFacilities.length}
        topContractName={summary.topContract?.name ?? null}
        topContractFacility={summary.topContract?.facility ?? null}
        topContractRebate={summary.topContract?.rebateEarned ?? 0}
      />

      <PerformanceControlBar
        timeRange={timeRange}
        onTimeRangeChange={setTimeRange}
        contractCount={contractPerformance.length}
        facilityCount={uniqueFacilities.length}
      />

      <Tabs defaultValue="overview" className="space-y-4">
        <TabsList>
          <TabsTrigger value="overview">Overview</TabsTrigger>
          <TabsTrigger value="contracts">By Contract</TabsTrigger>
          <TabsTrigger value="rebates">Rebate Progress</TabsTrigger>
          <TabsTrigger value="categories">By Category</TabsTrigger>
        </TabsList>

        <TabsContent value="overview" className="space-y-4">
          <PerformanceOverviewTab
            monthlyTrend={monthlyTrend ?? []}
            radar={performanceRadar}
            isLoading={isLoading}
          />
          <VendorCustomerConcentrationCard />
          <VendorTieInMembershipsCard />
        </TabsContent>

        <TabsContent value="contracts" className="space-y-4">
          <PerformanceContractsTab
            contracts={contractPerformance}
            rangeLabel={rangeLabel}
          />
        </TabsContent>

        <TabsContent value="rebates" className="space-y-4">
          <PerformanceRebatesTab
            allContracts={contractPerformance}
            filteredContracts={filteredContracts}
            displayedRebateTiers={displayedRebateTiers}
            uniqueFacilities={uniqueFacilities}
            rebateContractFilter={rebateContractFilter}
            rebateFacilityFilter={rebateFacilityFilter}
            onContractFilterChange={setRebateContractFilter}
            onFacilityFilterChange={setRebateFacilityFilter}
            onClearFilters={handleClearFilters}
            rangeLabel={rangeLabel}
            totalRebatesEarned={summary.totalRebatesEarned}
            effectiveRatePct={summary.effectiveRatePct}
          />
        </TabsContent>

        <TabsContent value="categories" className="space-y-4">
          <PerformanceCategoriesTab
            categories={categories ?? []}
            isLoading={categoriesLoading}
          />
        </TabsContent>
      </Tabs>
    </div>
  )
}
