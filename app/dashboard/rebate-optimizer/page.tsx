import { HydrationBoundary, dehydrate } from "@tanstack/react-query"
import { requireFacility } from "@/lib/actions/auth"
import { getQueryClient } from "@/lib/query/get-query-client"
import { RebateOptimizerClient } from "@/components/facility/rebate-optimizer/optimizer-client"
import { rebateOptimizerQueries } from "@/hooks/rebate-optimizer-queries"
import { purchaseOrderQueries } from "@/hooks/purchase-orders-queries"

export default async function RebateOptimizerPage() {
  const { facility } = await requireFacility()
  const queryClient = getQueryClient()
  await Promise.all([
    queryClient.prefetchQuery(rebateOptimizerQueries.opportunities(facility.id)),
    queryClient.prefetchQuery(rebateOptimizerQueries.engine(facility.id)),
    queryClient.prefetchQuery(rebateOptimizerQueries.crossVendorTieIns(facility.id)),
    queryClient.prefetchQuery(purchaseOrderQueries.facilityVendors(facility.id)),
  ])

  return (
    <HydrationBoundary state={dehydrate(queryClient)}>
      <RebateOptimizerClient facilityId={facility.id} />
    </HydrationBoundary>
  )
}
