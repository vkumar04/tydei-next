import { notFound } from "next/navigation"
import { HydrationBoundary, dehydrate } from "@tanstack/react-query"
import { requireFacility } from "@/lib/actions/auth"
import { getContract } from "@/lib/actions/contracts/get-contract"
import { getAccrualTimeline } from "@/lib/actions/contracts/accrual"
import { getContractPerformanceBundle } from "@/lib/actions/analytics/contract-performance-bundle"
import { ContractDetailClient } from "@/components/contracts/contract-detail-client"
import { getQueryClient } from "@/lib/query/get-query-client"
import { queryKeys } from "@/lib/query-keys"

export default async function ContractDetailPage({
  params,
}: {
  params: Promise<{ id: string }>
}) {
  const { id } = await params
  const { facility } = await requireFacility()

  let initialContract: Awaited<ReturnType<typeof getContract>> | null = null
  try {
    initialContract = await getContract(id)
  } catch (err) {
    const code = (err as { code?: string } | null)?.code
    if (code === "P2025") notFound()
    throw err
  }
  if (!initialContract) notFound()

  const queryClient = getQueryClient()
  const [initialPerformanceBundle] = await Promise.all([
    getContractPerformanceBundle(id).catch((err: unknown) => {
      console.warn("[contract-detail] performance bundle prefetch failed", err)
      return null
    }),
    queryClient.prefetchQuery({
      queryKey: queryKeys.contracts.accrualTimeline(id),
      queryFn: () => getAccrualTimeline(id),
    }),
  ])

  return (
    <HydrationBoundary state={dehydrate(queryClient)}>
      <ContractDetailClient
        contractId={id}
        facilityId={facility.id}
        initialContract={initialContract}
        initialPerformanceBundle={initialPerformanceBundle ?? undefined}
      />
    </HydrationBoundary>
  )
}
