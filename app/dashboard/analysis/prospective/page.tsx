import { requireFacility } from "@/lib/actions/auth"
import { getFacilityAnalysisData } from "@/lib/actions/facility-analysis-data"
import { getVendors } from "@/lib/actions/vendors"
import { AnalysisPageClient } from "@/components/facility/analysis/analysis-page-client"

function firstParam(v: string | string[] | undefined): string | null {
  if (Array.isArray(v)) return v[0] ?? null
  return v ?? null
}

export default async function AnalysisPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>
}) {
  const { facility } = await requireFacility()
  const [data, vendors, params] = await Promise.all([
    getFacilityAnalysisData(),
    getVendors(),
    searchParams,
  ])
  return (
    <AnalysisPageClient
      data={data}
      facilityId={facility.id}
      vendors={vendors}
      initialTab={firstParam(params.tab)}
      initialCompareId={firstParam(params.compare)}
      initialVendorId={firstParam(params.vendor)}
    />
  )
}
