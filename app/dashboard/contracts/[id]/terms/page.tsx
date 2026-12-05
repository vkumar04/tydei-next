import { ContractTermsPageClient } from "@/components/facility/contracts/contract-terms-page-client"
import { requireFacility } from "@/lib/actions/auth"
import { notFoundUnlessFacilityContract } from "@/lib/auth/page-gates"

export default async function ContractTermsPage({
  params,
}: {
  params: Promise<{ id: string }>
}) {
  const { facility } = await requireFacility()
  const { id } = await params
  await notFoundUnlessFacilityContract(id, facility.id)
  return <ContractTermsPageClient contractId={id} />
}
