import { notFound } from "next/navigation"
import { VendorContractEditClient } from "@/components/vendor/contracts/vendor-contract-edit-client"
import { redirectUnlessCanMutate } from "@/lib/auth/page-gates"
import { requireVendorDivisionScope } from "@/lib/divisions/caller-divisions"
import { vendorContractExistsForCaller } from "@/lib/vendor/contract-route-visibility"

export default async function VendorContractEditPage({
  params,
}: {
  params: Promise<{ id: string }>
}) {
  const { vendor, divisionIds } = await requireVendorDivisionScope()
  const { id } = await params
  const visible = await vendorContractExistsForCaller(vendor.id, divisionIds, {
    kind: "contract",
    id,
  })
  if (!visible) notFound()
  await redirectUnlessCanMutate(`/vendor/contracts/${id}`)
  return <VendorContractEditClient contractId={id} />
}
