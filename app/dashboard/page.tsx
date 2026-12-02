import { Suspense } from "react"
import { requireFacility } from "@/lib/actions/auth"
import { getDashboardKPISummary } from "@/lib/actions/dashboard/kpi"
import { getDashboardCharts } from "@/lib/actions/dashboard/lifecycle"
import { getContractStats } from "@/lib/actions/contracts/stats"
import {
  DashboardClient,
  type DashboardInitialData,
} from "@/components/facility/dashboard/dashboard-client"
import DashboardLoading from "./loading"

const CHART_MONTHS = 12

async function DashboardShell() {
  const { facility } = await requireFacility()

  const [kpiSummary, charts, contractStats] = await Promise.all([
    getDashboardKPISummary(),
    getDashboardCharts({ months: CHART_MONTHS }),
    getContractStats(),
  ])

  const initialData: DashboardInitialData = {
    kpiSummary,
    charts,
    contractStats,
  }

  return (
    <DashboardClient
      facilityId={facility.id}
      initialData={initialData}
      chartMonths={CHART_MONTHS}
    />
  )
}

export default function FacilityDashboardPage() {
  return (
    <Suspense fallback={<DashboardLoading />}>
      <DashboardShell />
    </Suspense>
  )
}
