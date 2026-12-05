import { getVendors } from "@/lib/actions/vendors"
import { getCategories } from "@/lib/actions/categories"
import { EditContractClient } from "@/components/contracts/edit-contract-client"
import { requireFacility } from "@/lib/actions/auth"
import { mappedCategoryUniverse } from "@/lib/contracts/mapped-category-universe"
import { notFoundUnlessFacilityContract, redirectUnlessCanMutate } from "@/lib/auth/page-gates"

export default async function EditContractPage({
  params,
}: {
  params: Promise<{ id: string }>
}) {
  const { facility } = await requireFacility()
  const { id } = await params
  await notFoundUnlessFacilityContract(id, facility.id)
  await redirectUnlessCanMutate(`/dashboard/contracts/${id}`)
  const [vendors, categories, mappedCategories] = await Promise.all([
    getVendors(),
    getCategories(),
    mappedCategoryUniverse(facility.id),
  ])

  return (
    <EditContractClient
      contractId={id}
      vendors={vendors}
      categories={categories}
      mappedCategories={mappedCategories}
    />
  )
}
