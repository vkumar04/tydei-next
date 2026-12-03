import { notFound } from "next/navigation"
import { PendingContractEditClient } from "@/components/vendor/contracts/pending-contract-edit-client"
import { redirectUnlessCanMutate } from "@/lib/auth/page-gates"
import { requireVendorDivisionScope } from "@/lib/divisions/caller-divisions"
import { vendorContractExistsForCaller } from "@/lib/vendor/contract-route-visibility"

export default async function PendingContractEditPage({
  params,
}: {
  params: Promise<{ id: string }>
}) {
  const { vendor, divisionIds } = await requireVendorDivisionScope()
  const { id } = await params
  const visible = await vendorContractExistsForCaller(vendor.id, divisionIds, {
    kind: "pending",
    id,
  })
  if (!visible) notFound()
  await redirectUnlessCanMutate("/vendor/contracts")
  return <PendingContractEditClient pendingContractId={id} />
}
