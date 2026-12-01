import { Suspense } from "react"
import { adminNav } from "@/lib/constants"
import { PortalShell } from "@/components/shared/shells/portal-shell"
import { PortalNav } from "@/components/shared/shells/portal-nav"
import { PortalUserMenu, UserMenuSkeleton } from "@/components/shared/shells/portal-user-menu"
import { AdminGate } from "@/components/shared/auth/access-gate"
import Loading from "./loading"

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  return (
    <PortalShell
      portal="admin"
      nav={<PortalNav items={adminNav} />}
      userMenu={
        <Suspense fallback={<UserMenuSkeleton />}>
          <PortalUserMenu portal="admin" />
        </Suspense>
      }
    >
      <Suspense fallback={<Loading />}>
        <AdminGate>{children}</AdminGate>
      </Suspense>
    </PortalShell>
  )
}
