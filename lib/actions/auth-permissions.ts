"use server"

import { getPrincipal } from "@/lib/auth/principal"
import {
  can,
  type AccessContext,
  type AccessSide,
  type AccessTier,
  type Permission,
} from "@/lib/auth/permissions"
import { AccessDeniedError } from "@/lib/auth/access-error"

export async function getCurrentAccessContext(): Promise<AccessContext | null> {
  const principal = await getPrincipal()
  if (!principal) return null

  const isPlatformAdmin = principal.role === "admin"
  const side: AccessSide = principal.role === "vendor" ? "vendor" : "facility"
  const tier: AccessTier =
    principal.accessTier ?? (isPlatformAdmin ? "super" : "user")
  return { tier, side }
}

export async function requireCan(perm: Permission): Promise<AccessContext> {
  const ctx = await getCurrentAccessContext()
  if (!ctx) throw new AccessDeniedError("Not authenticated")
  if (!can(perm, ctx)) {
    throw new AccessDeniedError(messageFor(perm))
  }
  return ctx
}

export async function requireCanMutate(): Promise<AccessContext> {
  return requireCan("mutate")
}

function messageFor(perm: Permission): string {
  switch (perm) {
    case "settings.view":
    case "settings.manage":
      return "Settings access requires a Super User"
    case "members.manage":
      return "Managing members requires a Super User"
    case "mutate":
      return "Your access is read-only"
    default:
      return "Not authorized"
  }
}
