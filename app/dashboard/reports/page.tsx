import { HydrationBoundary, dehydrate } from "@tanstack/react-query"
import { requireFacility } from "@/lib/actions/auth"
import { getQueryClient } from "@/lib/query/get-query-client"
import { ReportsClient } from "@/components/facility/reports/reports-client"
import { reportsHubQueries } from "@/components/facility/reports/reports-queries"

export default async function ReportsPage() {
  const { facility } = await requireFacility()
  const queryClient = getQueryClient()
  await Promise.all([
    queryClient.prefetchQuery(reportsHubQueries.contracts(facility.id)),
    queryClient.prefetchQuery(reportsHubQueries.vendors()),
    queryClient.prefetchQuery(reportsHubQueries.schedules(facility.id)),
  ])

  return (
    <HydrationBoundary state={dehydrate(queryClient)}>
      <ReportsClient facilityId={facility.id} />
    </HydrationBoundary>
  )
}
