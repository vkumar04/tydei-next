"use client"

import { useMemo, useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { Tabs, TabsContent } from "@/components/ui/tabs"
import {
  defaultVendorReportsRange,
  vendorReportsQueries,
} from "../vendor-reports-queries"
import { VendorReportsControlBar } from "./vendor-reports-control-bar"
import {
  VendorReportsTabRouter,
  computeAvailableVendorTabs,
} from "./vendor-reports-tab-router"
import { VendorReportsOverviewTab } from "./vendor-reports-overview-tab"
import { VendorReportsPerTypeTab } from "./vendor-reports-per-type-tab"
import { VendorReportsByRebateTypeTab } from "./vendor-reports-by-rebate-type-tab"
import { VendorReportsCalculationsTab } from "./vendor-reports-calculations-tab"
import {
  ReportPdfButton,
  tabToPdfReportType,
} from "@/components/shared/reports/report-pdf-button"
import type {
  ReportsDateRange,
  ReportTabKey,
  VendorReportsContract,
} from "./vendor-reports-types"

export interface VendorReportsHubClientProps {
  vendorId: string
  facilities: { id: string; name: string }[]
}

const TYPE_TO_TAB: Record<string, ReportTabKey> = {
  usage: "usage",
  capital: "capital",
  service: "service",
  tie_in: "tie_in",
  grouped: "grouped",
  pricing_only: "pricing",
}

export function VendorReportsHubClient({
  vendorId,
  facilities,
}: VendorReportsHubClientProps) {
  const [dateRange, setDateRange] = useState<ReportsDateRange>(defaultVendorReportsRange)
  const [selectedFacilityId, setSelectedFacilityId] = useState("all")
  const [selectedContractId, setSelectedContractId] = useState("all")
  const [activeTab, setActiveTab] = useState<ReportTabKey>("overview")

  const { data: contractsRaw } = useQuery(vendorReportsQueries.contracts(vendorId))

  const contracts = useMemo<VendorReportsContract[]>(() => {
    return (contractsRaw ?? []) as VendorReportsContract[]
  }, [contractsRaw])

  const facilityScopedContracts = useMemo<VendorReportsContract[]>(() => {
    if (selectedFacilityId === "all") return contracts
    return contracts.filter((c) => c.facilityId === selectedFacilityId)
  }, [contracts, selectedFacilityId])

  const selectedContract = useMemo<VendorReportsContract | null>(
    () =>
      selectedContractId === "all"
        ? null
        : (contracts.find((c) => c.id === selectedContractId) ?? null),
    [contracts, selectedContractId],
  )

  const [routedContractId, setRoutedContractId] = useState<string | null>(
    null,
  )
  const availableTabs = computeAvailableVendorTabs(selectedContract)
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

  function handleFacilityChange(facilityId: string) {
    setSelectedFacilityId(facilityId)
    setSelectedContractId("all")
  }

  return (
    <div className="space-y-6">
      <VendorReportsControlBar
        dateRange={dateRange}
        onDateRangeChange={setDateRange}
        selectedFacilityId={selectedFacilityId}
        onFacilityChange={handleFacilityChange}
        selectedContractId={selectedContractId}
        onContractChange={setSelectedContractId}
        facilities={facilities}
        contracts={contracts}
      />

      <div id="vendor-reports-tabs">
        <Tabs
          value={activeTab}
          onValueChange={(v) => setActiveTab(v as ReportTabKey)}
        >
          <div className="flex items-center justify-between gap-2">
            <VendorReportsTabRouter selectedContract={selectedContract} />
            <ReportPdfButton
              scope="vendor"
              reportType={tabToPdfReportType(activeTab)}
              dateRange={dateRange}
              facilityId={selectedFacilityId}
              contractId={selectedContractId}
            />
          </div>

          <TabsContent value="overview" className="mt-4">
            <VendorReportsOverviewTab
              vendorId={vendorId}
              dateRange={dateRange}
              facilityId={selectedFacilityId}
              selectedContract={selectedContract}
            />
          </TabsContent>

          {(
            ["usage", "capital", "service", "tie_in", "grouped", "pricing"] as const
          ).map((tab) => (
            <TabsContent key={tab} value={tab} className="mt-4">
              <VendorReportsPerTypeTab
                tab={tab}
                vendorId={vendorId}
                dateRange={dateRange}
                facilityId={selectedFacilityId}
                selectedContract={selectedContract}
              />
            </TabsContent>
          ))}

          <TabsContent value="by_rebate_type" className="mt-4">
            <VendorReportsByRebateTypeTab
              vendorId={vendorId}
              facilityId={selectedFacilityId}
            />
          </TabsContent>

          <TabsContent value="calculations" className="mt-4">
            <VendorReportsCalculationsTab
              vendorId={vendorId}
              contracts={facilityScopedContracts}
              selectedContract={selectedContract}
              onSelectContract={setSelectedContractId}
            />
          </TabsContent>
        </Tabs>
      </div>
    </div>
  )
}
