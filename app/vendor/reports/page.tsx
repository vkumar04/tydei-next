import { HydrationBoundary, dehydrate } from "@tanstack/react-query"
import { requireVendor } from "@/lib/actions/auth"
import { getVendorRelatedFacilities } from "@/lib/actions/vendor-prospective"
import { getQueryClient } from "@/lib/query/get-query-client"
import { VendorReportsClient } from "@/components/vendor/reports-client"
import {
  defaultVendorReportsRange,
  ninetyDaysAgoIso,
  todayIso,
  vendorReportsQueries,
} from "@/components/vendor/reports/vendor-reports-queries"

export default async function VendorReportsPage() {
  const { vendor } = await requireVendor()
  const queryClient = getQueryClient()

  const [facilities] = await Promise.all([
    getVendorRelatedFacilities(),
    queryClient.prefetchQuery(vendorReportsQueries.contracts(vendor.id)),
    queryClient.prefetchQuery(
      vendorReportsQueries.overview(vendor.id, "all", defaultVendorReportsRange()),
    ),
    queryClient.prefetchQuery(
      vendorReportsQueries.purchaseLeakage(vendor.id, {
        from: ninetyDaysAgoIso(),
        to: todayIso(),
      }),
    ),
  ])

  return (
    <HydrationBoundary state={dehydrate(queryClient)}>
      <VendorReportsClient vendorId={vendor.id} facilities={facilities} />
    </HydrationBoundary>
  )
}
