import { HydrationBoundary, dehydrate } from "@tanstack/react-query"
import { requireVendor } from "@/lib/actions/auth"
import { getQueryClient } from "@/lib/query/get-query-client"
import { VendorDashboardClient } from "@/components/vendor/dashboard/vendor-dashboard-client"
import {
  defaultVendorDashboardRange,
  vendorDashboardQueries,
} from "@/hooks/vendor-dashboard-queries"

export default async function VendorDashboard() {
  const { vendor } = await requireVendor()
  const queryClient = getQueryClient()
  await Promise.all([
    queryClient.prefetchQuery(vendorDashboardQueries.stats(vendor.id)),
    queryClient.prefetchQuery(
      vendorDashboardQueries.spendTrend(vendor.id, defaultVendorDashboardRange()),
    ),
    queryClient.prefetchQuery(vendorDashboardQueries.marketShareByCategory(vendor.id)),
    queryClient.prefetchQuery(vendorDashboardQueries.contractStatus(vendor.id)),
    queryClient.prefetchQuery(vendorDashboardQueries.recentContracts(vendor.id)),
  ])

  return (
    <HydrationBoundary state={dehydrate(queryClient)}>
      <VendorDashboardClient
        vendorId={vendor.id}
        vendorName={vendor.name}
      />
    </HydrationBoundary>
  )
}
