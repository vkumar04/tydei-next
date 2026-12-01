import { HydrationBoundary, dehydrate } from "@tanstack/react-query"
import { requireVendor } from "@/lib/actions/auth"
import { getQueryClient } from "@/lib/query/get-query-client"
import { VendorRenewalsClient } from "@/components/vendor/renewals/vendor-renewals-client"
import {
  VENDOR_RENEWALS_PORTFOLIO_FILTERS,
  VENDOR_RENEWALS_WINDOW_DAYS,
  renewalsQueries,
} from "@/hooks/vendor-renewals-queries"

export default async function VendorRenewalsPage() {
  const { vendor } = await requireVendor()
  const queryClient = getQueryClient()
  await Promise.all([
    queryClient.prefetchQuery(
      renewalsQueries.expiring(vendor.id, VENDOR_RENEWALS_WINDOW_DAYS, "vendor"),
    ),
    queryClient.prefetchQuery(
      renewalsQueries.vendorContracts(vendor.id, VENDOR_RENEWALS_PORTFOLIO_FILTERS),
    ),
    queryClient.prefetchQuery(renewalsQueries.vendorPendingContracts(vendor.id)),
  ])

  return (
    <HydrationBoundary state={dehydrate(queryClient)}>
      <VendorRenewalsClient vendorId={vendor.id} />
    </HydrationBoundary>
  )
}
