import { Suspense } from "react"
import { requireFacility } from "@/lib/actions/auth"
import { RenewalsClient } from "@/components/facility/renewals/renewals-client"
import RenewalsLoading from "./loading"

export default async function RenewalsPage() {
  const { facility, user } = await requireFacility()

  return (
    <Suspense fallback={<RenewalsLoading />}>
      <RenewalsClient facilityId={facility.id} currentUserId={user.id} />
    </Suspense>
  )
}
