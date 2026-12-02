"use client"

import { Suspense, type ReactNode } from "react"
import Link from "next/link"
import type { PortalRole } from "@/lib/types"
import { Shield } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import {
  SidebarProvider,
  Sidebar,
  SidebarContent,
  SidebarHeader,
  SidebarFooter,
  SidebarInset,
  SidebarTrigger,
} from "@/components/ui/sidebar"
import { ScrollArea } from "@/components/ui/scroll-area"
import { ThemeToggle } from "@/components/shared/theme-toggle"
import { CommandSearch } from "@/components/shared/shells/command-search"
import { NotificationBell, NotificationBellPlaceholder } from "@/components/shared/notification-bell"

interface PortalShellProps {
  portal: PortalRole
  nav: ReactNode
  sidebarHeader?: ReactNode
  userMenu: ReactNode
  alertBell?: ReactNode
  children: ReactNode
}

export function PortalShell({
  portal,
  nav,
  sidebarHeader,
  userMenu,
  alertBell,
  children,
}: PortalShellProps) {
  return (
    <SidebarProvider>
      <Sidebar>
        <SidebarHeader className="p-0">
          <div className="flex h-16 items-center gap-2 border-b border-sidebar-border px-4">
            <Link href="/" className="flex items-center gap-2 hover:opacity-80 transition-opacity">
              <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-primary to-accent shadow-lg">
                <span className="text-base font-bold text-primary-foreground">T</span>
              </div>
              <div className="flex flex-col">
                <span className="text-sm font-semibold text-sidebar-foreground">
                  TYDEi
                </span>
                <span className="text-xs text-sidebar-foreground/70">
                  Healthcare Platform
                </span>
              </div>
            </Link>
          </div>
          {(sidebarHeader || portal === "admin") && (
            <div className="border-b border-sidebar-border px-4 py-3">
              {sidebarHeader ?? (
                <Badge
                  variant="secondary"
                  className="bg-sidebar-accent text-sidebar-accent-foreground"
                >
                  <Shield className="mr-1 h-3 w-3" />
                  Admin Portal
                </Badge>
              )}
            </div>
          )}
        </SidebarHeader>
        <SidebarContent className="p-0">
          <ScrollArea className="flex-1 px-3 py-4">
            {nav}
          </ScrollArea>
        </SidebarContent>
        <SidebarFooter className="border-t border-sidebar-border p-4">
          {userMenu}
        </SidebarFooter>
      </Sidebar>
      <SidebarInset>
        <header className="grid h-16 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-4 border-b bg-card px-4 lg:px-6">
          <SidebarTrigger className="-ml-1" />

          <div className="mx-auto w-full min-w-0 max-w-xl">
            {portal !== "admin" && <CommandSearch />}
          </div>

          <div className="flex items-center gap-1 justify-self-end">
            <ThemeToggle />
            {alertBell}
            <Suspense fallback={<NotificationBellPlaceholder />}>
              <NotificationBell />
            </Suspense>
          </div>
        </header>

        <main className="flex-1 overflow-auto bg-secondary/30">
          <div className="container mx-auto p-4 lg:p-6">
            {children}
          </div>
        </main>
      </SidebarInset>
    </SidebarProvider>
  )
}
