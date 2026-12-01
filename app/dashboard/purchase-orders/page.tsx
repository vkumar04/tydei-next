import { HydrationBoundary, dehydrate } from "@tanstack/react-query"
import { requireFacility } from "@/lib/actions/auth"
import { getQueryClient } from "@/lib/query/get-query-client"
import { POList } from "@/components/facility/purchase-orders/po-list"
import {
  PO_LIST_PAGE_SIZE,
  purchaseOrderQueries,
} from "@/hooks/purchase-orders-queries"

export default async function PurchaseOrdersPage() {
  const { facility } = await requireFacility()
  const queryClient = getQueryClient()
  await Promise.all([
    queryClient.prefetchQuery(
      purchaseOrderQueries.list(facility.id, {
        status: undefined,
        vendorId: undefined,
        page: 1,
        pageSize: PO_LIST_PAGE_SIZE,
      }),
    ),
    queryClient.prefetchQuery(purchaseOrderQueries.stats(facility.id)),
    queryClient.prefetchQuery(purchaseOrderQueries.facilityVendors(facility.id)),
  ])

  return (
    <HydrationBoundary state={dehydrate(queryClient)}>
      <POList facilityId={facility.id} />
    </HydrationBoundary>
  )
}
