import { notFound } from "next/navigation"
import { HydrationBoundary, dehydrate } from "@tanstack/react-query"
import { requireFacility } from "@/lib/actions/auth"
import { getQueryClient } from "@/lib/query/get-query-client"
import { caseCostingQueries } from "@/components/facility/case-costing/case-costing-queries"
import { CaseDetailClient } from "@/components/facility/case-costing/case-detail-client"

export default async function CaseDetailPage({
  params,
}: {
  params: Promise<{ id: string }>
}) {
  const { id } = await params
  await requireFacility()
  const queryClient = getQueryClient()
  const detail = await queryClient.fetchQuery(caseCostingQueries.caseDetail(id))
  if (!detail) notFound()

  return (
    <HydrationBoundary state={dehydrate(queryClient)}>
      <CaseDetailClient caseId={id} />
    </HydrationBoundary>
  )
}
