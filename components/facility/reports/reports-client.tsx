"use client"

import { useMemo, useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { Tabs, TabsContent } from "@/components/ui/tabs"
import { reportsHubQueries } from "./reports-queries"
import { ReportsHero } from "./reports-hero"
import { ReportsControlBar } from "./reports-control-bar"
import {
  ReportsTabRouter,
  computeAvailableTabs,
} from "./reports-tab-router"
import { ReportsOverviewTab } from "./reports-overview-tab"
import { ReportsPerTypeTab } from "./reports-per-type-tab"
import { ReportsByRebateTypeTab } from "./reports-by-rebate-type-tab"
import { ReportsCalculationsTab } from "./reports-calculations-tab"
import { ReportsScheduleDialog } from "./reports-schedule-dialog"
import {
  ReportPdfButton,
  tabToPdfReportType,
} from "@/components/shared/reports/report-pdf-button"
import {
  REPORTS_DEFAULT_RANGE_MONTHS,
  reportMonthsRange,
  vendorsFromContracts,
} from "@/lib/reports/date-presets"
import type {
  ReportsContract,
  ReportsDateRange,
  ReportTabKey,
} from "./reports-types"

export interface ReportsClientProps {
  facilityId: string
}

const TYPE_TO_TAB: Record<string, ReportTabKey> = {
  usage: "usage",
  capital: "capital",
  service: "service",
  tie_in: "tie_in",
  grouped: "grouped",
  pricing_only: "pricing",
}

function defaultRange(): ReportsDateRange {
  return reportMonthsRange(REPORTS_DEFAULT_RANGE_MONTHS)
}

export function ReportsClient({ facilityId }: ReportsClientProps) {
  const [dateRange, setDateRange] = useState<ReportsDateRange>(defaultRange)
  const [selectedVendorId, setSelectedVendorId] = useState("all")
  const [selectedContractId, setSelectedContractId] = useState("all")
  const [activeTab, setActiveTab] = useState<ReportTabKey>("overview")
  const [scheduleOpen, setScheduleOpen] = useState(false)

  const { data: contractsRaw } = useQuery(reportsHubQueries.contracts(facilityId))

  const { data: schedulesRaw } = useQuery(reportsHubQueries.schedules(facilityId))

  const contracts = useMemo<ReportsContract[]>(() => {
    return (contractsRaw ?? []) as ReportsContract[]
  }, [contractsRaw])

  const vendors = useMemo(() => vendorsFromContracts(contracts), [contracts])

  const vendorContracts = useMemo<ReportsContract[]>(
    () =>
      selectedVendorId === "all"
        ? contracts
        : contracts.filter((c) => c.vendorId === selectedVendorId),
    [contracts, selectedVendorId],
  )

  const scheduleStats = useMemo(() => {
    const rows = schedulesRaw ?? []
    const active = rows.filter((s) => s.isActive).length
    const mostRecent = rows.reduce<string | null>((acc, s) => {
      if (!s.lastSentAt) return acc
      if (!acc) return s.lastSentAt
      return s.lastSentAt > acc ? s.lastSentAt : acc
    }, null)
    return { active, total: rows.length, lastSentAt: mostRecent }
  }, [schedulesRaw])

  const selectedContract = useMemo<ReportsContract | null>(
    () =>
      selectedContractId === "all"
        ? null
        : (vendorContracts.find((c) => c.id === selectedContractId) ?? null),
    [vendorContracts, selectedContractId],
  )

  const [routedContractId, setRoutedContractId] = useState<string | null>(
    null,
  )
  const availableTabs = computeAvailableTabs(selectedContract)
  const currentContractId = selectedContract?.id ?? null
  if (currentContractId !== routedContractId) {
    setRoutedContractId(currentContractId)
    const typeTab = selectedContract
      ? TYPE_TO_TAB[selectedContract.contractType]
      : undefined
    if (typeTab && availableTabs.includes(typeTab)) {
      setActiveTab(typeTab)
    } else if (!availableTabs.includes(activeTab)) {
      setActiveTab("overview")
    }
  } else if (!availableTabs.includes(activeTab)) {
    setActiveTab("overview")
  }

  function handleVendorChange(vendorId: string) {
    setSelectedVendorId(vendorId)
    setSelectedContractId("all")
  }

  return (
    <div className="space-y-6">
      <ReportsHero
        contractCount={vendorContracts.length}
        vendorCount={vendorsFromContracts(vendorContracts).length}
        activeSchedules={scheduleStats.active}
        totalSchedules={scheduleStats.total}
        lastSentAt={scheduleStats.lastSentAt}
        priceDiscrepancyHref="/dashboard/reports/price-discrepancy"
        onOpenScheduledReports={() => setScheduleOpen(true)}
      />

      <ReportsControlBar
        dateRange={dateRange}
        onDateRangeChange={setDateRange}
        selectedVendorId={selectedVendorId}
        onVendorChange={handleVendorChange}
        selectedContractId={selectedContractId}
        onContractChange={setSelectedContractId}
        vendors={vendors}
        contracts={contracts}
        onOpenScheduledReports={() => setScheduleOpen(true)}
      />

      <div id="reports-tabs">
        <Tabs
          value={activeTab}
          onValueChange={(v) => setActiveTab(v as ReportTabKey)}
        >
          <div className="flex items-center justify-between gap-2">
            <ReportsTabRouter selectedContract={selectedContract} />
            <ReportPdfButton
              scope="facility"
              reportType={tabToPdfReportType(activeTab)}
              dateRange={dateRange}
              contractId={selectedContractId}
              vendorId={selectedVendorId}
            />
          </div>

          <TabsContent value="overview" className="mt-4">
            <ReportsOverviewTab
              facilityId={facilityId}
              dateRange={dateRange}
              vendorId={selectedVendorId}
            />
          </TabsContent>

          {(
            ["usage", "capital", "service", "tie_in", "grouped", "pricing"] as const
          ).map((tab) => (
            <TabsContent key={tab} value={tab} className="mt-4">
              <ReportsPerTypeTab
                tab={tab}
                facilityId={facilityId}
                dateRange={dateRange}
                selectedContract={selectedContract}
                vendorId={selectedVendorId}
              />
            </TabsContent>
          ))}

          <TabsContent value="by_rebate_type" className="mt-4">
            <ReportsByRebateTypeTab vendorId={selectedVendorId} />
          </TabsContent>

          <TabsContent value="calculations" className="mt-4">
            <ReportsCalculationsTab
              contracts={vendorContracts}
              selectedContract={selectedContract}
              onSelectContract={setSelectedContractId}
            />
          </TabsContent>
        </Tabs>
      </div>

      <ReportsScheduleDialog
        facilityId={facilityId}
        open={scheduleOpen}
        onOpenChange={setScheduleOpen}
      />
    </div>
  )
}
