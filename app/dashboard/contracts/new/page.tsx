import { getVendors } from "@/lib/actions/vendors"
import { getCategories } from "@/lib/actions/categories"
import { NewContractClient } from "@/components/contracts/new-contract-client"
import { requireFacility } from "@/lib/actions/auth"
import { mappedCategoryUniverse } from "@/lib/contracts/mapped-category-universe"
import { redirectUnlessCanMutate } from "@/lib/auth/page-gates"

export default async function NewContractPage() {
  const { facility } = await requireFacility()
  await redirectUnlessCanMutate("/dashboard/contracts")
  const [vendors, categories, mappedCategories] = await Promise.all([
    getVendors(),
    getCategories(),
    mappedCategoryUniverse(facility.id),
  ])

  return (
    <NewContractClient
      vendors={vendors}
      categories={categories}
      mappedCategories={mappedCategories}
    />
  )
}
