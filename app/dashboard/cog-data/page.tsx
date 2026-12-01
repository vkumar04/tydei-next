import { HydrationBoundary, dehydrate } from "@tanstack/react-query"
import { requireFacility } from "@/lib/actions/auth"
import { getQueryClient } from "@/lib/query/get-query-client"
import { COGDataClient } from "@/components/facility/cog/cog-data-client"
import { COG_RECORDS_PAGE_SIZE, cogQueries } from "@/hooks/cog-queries"

export default async function COGDataPage() {
  const { facility } = await requireFacility()
  const queryClient = getQueryClient()
  await Promise.all([
    queryClient.prefetchQuery(cogQueries.stats(facility.id)),
    queryClient.prefetchQuery(cogQueries.vendorConcentration(facility.id)),
    queryClient.prefetchQuery(cogQueries.spendTrend(facility.id)),
    queryClient.prefetchQuery(cogQueries.pricingImportHistory(facility.id)),
    queryClient.prefetchQuery(
      cogQueries.records(facility.id, { page: 1, pageSize: COG_RECORDS_PAGE_SIZE }),
    ),
    queryClient.prefetchQuery(cogQueries.allVendors()),
  ])

  return (
    <HydrationBoundary state={dehydrate(queryClient)}>
      <COGDataClient facilityId={facility.id} />
    </HydrationBoundary>
  )
}
