import { Suspense } from "react"
import { vendorNav } from "@/lib/constants"
import { PortalShell } from "@/components/shared/shells/portal-shell"
import { PortalNav } from "@/components/shared/shells/portal-nav"
import { PortalUserMenu, UserMenuSkeleton } from "@/components/shared/shells/portal-user-menu"
import { PortalAlertBell } from "@/components/shared/shells/portal-alert-bell"
import { AlertBellPlaceholder } from "@/components/shared/shells/alert-bell"
import { AccessGate } from "@/components/shared/auth/access-gate"
import Loading from "./loading"

export default function VendorLayout({ children }: { children: React.ReactNode }) {
  return (
    <PortalShell
      portal="vendor"
      nav={<PortalNav items={vendorNav} />}
      userMenu={
        <Suspense fallback={<UserMenuSkeleton />}>
          <PortalUserMenu portal="vendor" />
        </Suspense>
      }
      alertBell={
        <Suspense fallback={<AlertBellPlaceholder portal="vendor" />}>
          <PortalAlertBell portal="vendor" />
        </Suspense>
      }
    >
      <Suspense fallback={<Loading />}>
        <AccessGate side="vendor">{children}</AccessGate>
      </Suspense>
    </PortalShell>
  )
}
