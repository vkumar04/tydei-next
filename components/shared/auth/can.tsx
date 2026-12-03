"use client"

import type { ReactNode } from "react"
import type { Permission } from "@/lib/auth/permissions"
import { useCan, useCanMutate } from "@/components/shared/auth/access-context"

export function Can({
  permission,
  children,
  fallback = null,
}: {
  permission: Permission
  children: ReactNode
  fallback?: ReactNode
}) {
  return useCan(permission) ? <>{children}</> : <>{fallback}</>
}

export function ReadOnlyGuard({
  children,
  title = "Your access is read-only",
}: {
  children: ReactNode
  title?: string
}) {
  const canMutate = useCanMutate()
  if (canMutate) return <>{children}</>
  return (
    <div title={title} className="min-w-0 cursor-not-allowed" aria-disabled="true">
      <fieldset disabled inert className="m-0 min-w-0 border-0 p-0 opacity-60">
        {children}
      </fieldset>
    </div>
  )
}

export function MutateOnly({ children }: { children: ReactNode }) {
  return useCanMutate() ? <>{children}</> : null
}
