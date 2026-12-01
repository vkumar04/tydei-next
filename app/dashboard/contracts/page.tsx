import { HydrationBoundary, dehydrate } from "@tanstack/react-query"
import { requireFacility } from "@/lib/actions/auth"
import { getQueryClient } from "@/lib/query/get-query-client"
import { ContractsListClient } from "@/components/contracts/contracts-list-client"
import {
  CONTRACTS_LIST_PAGE_SIZE,
  contractQueries,
  parseFacilityScope,
} from "@/hooks/contracts-queries"

export default async function ContractsPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>
}) {
  const session = await requireFacility()
  const facilityId = session.facility.id
  const { scope } = await searchParams
  const facilityScope = parseFacilityScope(typeof scope === "string" ? scope : null)
  const queryClient = getQueryClient()
  await Promise.all([
    queryClient.prefetchQuery(
      contractQueries.list(facilityId, {
        facilityScope,
        pageSize: CONTRACTS_LIST_PAGE_SIZE,
      }),
    ),
    queryClient.prefetchQuery(contractQueries.stats(facilityId, facilityScope)),
    queryClient.prefetchQuery(contractQueries.facilityPending(facilityId)),
  ])

  return (
    <HydrationBoundary state={dehydrate(queryClient)}>
      <ContractsListClient facilityId={facilityId} userId={session.user.id} />
    </HydrationBoundary>
  )
}
