import { HydrationBoundary, dehydrate } from "@tanstack/react-query"
import { requireVendor } from "@/lib/actions/auth"
import { getVendorRelatedFacilities } from "@/lib/actions/vendor-prospective"
import { getQueryClient } from "@/lib/query/get-query-client"
import { vendorProspectiveQueries } from "@/hooks/vendor-prospective-queries"
import { VendorProspectiveClient } from "./prospective-client"

export default async function VendorProspectivePage() {
  const { vendor } = await requireVendor()
  const queryClient = getQueryClient()

  const [facilities] = await Promise.all([
    getVendorRelatedFacilities(),
    queryClient.prefetchQuery(vendorProspectiveQueries.proposals(vendor.id)),
    queryClient.prefetchQuery(vendorProspectiveQueries.benchmarks(vendor.id)),
    queryClient.prefetchQuery(vendorProspectiveQueries.dividendProposals(vendor.id)),
    queryClient.prefetchQuery(vendorProspectiveQueries.payorVolumeDatasets(vendor.id)),
    queryClient.prefetchQuery(vendorProspectiveQueries.proformaStatements(vendor.id)),
    queryClient.prefetchQuery(vendorProspectiveQueries.medicareRateSets(vendor.id)),
    queryClient.prefetchQuery(vendorProspectiveQueries.medicareRateOverrides(vendor.id)),
    queryClient.prefetchQuery(vendorProspectiveQueries.divisionsWithMembers(vendor.id)),
    queryClient.prefetchQuery(vendorProspectiveQueries.opportunityData(vendor.id)),
  ])

  return (
    <HydrationBoundary state={dehydrate(queryClient)}>
      <VendorProspectiveClient vendorId={vendor.id} facilities={facilities} />
    </HydrationBoundary>
  )
}
