import { HydrationBoundary, dehydrate } from "@tanstack/react-query"
import { requireVendor } from "@/lib/actions/auth"
import { getQueryClient } from "@/lib/query/get-query-client"
import { PerformanceClient } from "@/components/vendor/performance/performance-client"
import {
  DEFAULT_PERFORMANCE_RANGE,
  vendorPerformanceQueries,
} from "@/components/vendor/performance/performance-queries"

export default async function VendorPerformancePage() {
  const { vendor } = await requireVendor()
  const queryClient = getQueryClient()
  await Promise.all([
    queryClient.prefetchQuery(vendorPerformanceQueries.performance(vendor.id)),
    queryClient.prefetchQuery(
      vendorPerformanceQueries.contracts(vendor.id, DEFAULT_PERFORMANCE_RANGE),
    ),
    queryClient.prefetchQuery(vendorPerformanceQueries.monthlyTrend(vendor.id)),
    queryClient.prefetchQuery(vendorPerformanceQueries.categories(vendor.id)),
    queryClient.prefetchQuery(vendorPerformanceQueries.tiers(vendor.id)),
    queryClient.prefetchQuery(vendorPerformanceQueries.customerConcentration()),
    queryClient.prefetchQuery(vendorPerformanceQueries.tieInMemberships()),
  ])

  return (
    <HydrationBoundary state={dehydrate(queryClient)}>
      <PerformanceClient vendorId={vendor.id} />
    </HydrationBoundary>
  )
}
