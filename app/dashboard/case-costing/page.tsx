import { HydrationBoundary, dehydrate } from "@tanstack/react-query"
import { requireFacility } from "@/lib/actions/auth"
import { getQueryClient } from "@/lib/query/get-query-client"
import { CaseCostingClient } from "@/components/facility/case-costing/case-costing-client"
import { CaseCostingExplainer } from "@/components/facility/case-costing/case-costing-explainer"
import { caseCostingQueries } from "@/components/facility/case-costing/case-costing-queries"

export default async function CaseCostingPage() {
  const { facility } = await requireFacility()
  const queryClient = getQueryClient()
  await Promise.all([
    queryClient.prefetchQuery(caseCostingQueries.cases(facility.id, {})),
    queryClient.prefetchQuery(caseCostingQueries.casesCount(facility.id, {})),
    queryClient.prefetchQuery(caseCostingQueries.surgeonScorecards(facility.id)),
    queryClient.prefetchQuery(caseCostingQueries.facilityAverages(facility.id)),
    queryClient.prefetchQuery(caseCostingQueries.compliance(facility.id)),
    queryClient.prefetchQuery(caseCostingQueries.payorMix(facility.id)),
    queryClient.prefetchQuery(caseCostingQueries.payorMarginOptions()),
  ])

  return (
    <div className="space-y-6">
      <CaseCostingExplainer />
      <HydrationBoundary state={dehydrate(queryClient)}>
        <CaseCostingClient facilityId={facility.id} facilityName={facility.name} />
      </HydrationBoundary>
    </div>
  )
}
