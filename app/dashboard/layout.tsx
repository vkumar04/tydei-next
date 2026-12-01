import { Suspense } from "react"
import { facilityNav } from "@/lib/constants"
import { PortalShell } from "@/components/shared/shells/portal-shell"
import { PortalNav } from "@/components/shared/shells/portal-nav"
import { PortalUserMenu, UserMenuSkeleton } from "@/components/shared/shells/portal-user-menu"
import { PortalAlertBell } from "@/components/shared/shells/portal-alert-bell"
import { AlertBellPlaceholder } from "@/components/shared/shells/alert-bell"
import { AccessGate } from "@/components/shared/auth/access-gate"
import Loading from "./loading"

export default function FacilityLayout({ children }: { children: React.ReactNode }) {
  return (
    <PortalShell
      portal="facility"
      nav={<PortalNav items={facilityNav} />}
      userMenu={
        <Suspense fallback={<UserMenuSkeleton />}>
          <PortalUserMenu portal="facility" />
        </Suspense>
      }
      alertBell={
        <Suspense fallback={<AlertBellPlaceholder portal="facility" />}>
          <PortalAlertBell portal="facility" />
        </Suspense>
      }
    >
      <Suspense fallback={<Loading />}>
        <AccessGate side="facility">{children}</AccessGate>
      </Suspense>
    </PortalShell>
  )
}
