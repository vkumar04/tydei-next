"use client"

import { useState } from "react"
import { LineChart, FileUp } from "lucide-react"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"

import type { FacilityAnalysisData } from "@/lib/actions/facility-analysis-data"
import { AnalysisDashboardClient } from "@/components/facility/analysis/dashboard/analysis-dashboard-client"
import {
  ProspectiveClient,
  VALID_TABS,
} from "@/components/facility/analysis/prospective/prospective-client"
import type { VendorOption } from "@/components/facility/analysis/prospective/types"

export function AnalysisPageClient({
  data,
  facilityId,
  vendors,
  initialTab = null,
  initialCompareId = null,
  initialVendorId = null,
}: {
  data: FacilityAnalysisData
  facilityId: string
  vendors: VendorOption[]
  initialTab?: string | null
  initialCompareId?: string | null
  initialVendorId?: string | null
}) {
  const hasRealTab =
    !!initialTab && (VALID_TABS as readonly string[]).includes(initialTab)
  const [view, setView] = useState<"current-state" | "proposals">(
    hasRealTab || initialCompareId || initialVendorId
      ? "proposals"
      : "current-state",
  )

  return (
    <div className="p-6">
      <Tabs value={view} onValueChange={(v) => setView(v as typeof view)}>
        <TabsList>
          <TabsTrigger value="current-state" className="gap-2">
            <LineChart className="h-4 w-4" />
            Current State
          </TabsTrigger>
          <TabsTrigger value="proposals" className="gap-2">
            <FileUp className="h-4 w-4" />
            Evaluate Proposals
          </TabsTrigger>
        </TabsList>

        <TabsContent value="current-state" className="mt-2">
          <div className="-mx-6">
            <AnalysisDashboardClient data={data} />
          </div>
        </TabsContent>

        <TabsContent value="proposals" className="mt-2">
          <div className="-mx-6">
            <ProspectiveClient
              facilityId={facilityId}
              vendors={vendors}
              initialCompareId={initialCompareId}
              initialVendorId={initialVendorId}
              initialTab={initialTab}
            />
          </div>
        </TabsContent>
      </Tabs>
    </div>
  )
}
