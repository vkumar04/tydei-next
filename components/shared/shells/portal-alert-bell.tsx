import { getPrincipal } from "@/lib/auth/principal"
import { getOpenAlertCount } from "@/lib/actions/alerts"
import { AlertBell } from "@/components/shared/shells/alert-bell"

export async function PortalAlertBell({ portal }: { portal: "facility" | "vendor" }) {
  const principal = await getPrincipal()
  const entityId = portal === "facility" ? principal?.facility?.id : principal?.vendor?.id
  if (!entityId) return <AlertBell portal={portal} />
  const initialCount = await getOpenAlertCount({ portalType: portal })
  return (
    <AlertBell
      portal={portal}
      facilityId={portal === "facility" ? entityId : undefined}
      vendorId={portal === "vendor" ? entityId : undefined}
      initialCount={initialCount}
    />
  )
}
