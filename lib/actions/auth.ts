"use server"

import { headers } from "next/headers"
import { redirect } from "next/navigation"
import { connection } from "next/server"
import { auth } from "@/lib/auth-server"
import { getPrincipal, getSession } from "@/lib/auth/principal"
import { rateLimit } from "@/lib/rate-limit"
import { clientIp } from "@/lib/actions/request-ip"
import type { UserRole } from "@/lib/generated/prisma/client"
import { roleConfig } from "@/lib/constants"
import { AccessDeniedError } from "@/lib/auth/access-denied"

async function denyingARender(): Promise<boolean> {
  return !(await headers()).has("next-action")
}

export async function requireAuth() {
  await connection()
  const session = await getSession()

  if (!session) {
    if (await denyingARender()) redirect("/login")
    throw new AccessDeniedError("Your session has expired. Please sign in again.")
  }

  return session
}

async function requirePrincipal(role: UserRole) {
  await connection()
  const principal = await getPrincipal()

  if (!principal) {
    if (await denyingARender()) redirect("/login")
    throw new AccessDeniedError("Your session has expired. Please sign in again.")
  }

  if (principal.role !== role) {
    const userRole = principal.role ?? "facility"
    if (await denyingARender()) redirect(roleConfig[userRole].defaultRedirect)
    throw new AccessDeniedError(
      "You don't have access to this area. If you think that's wrong, sign " +
        "out and back in.",
    )
  }

  return principal
}

export async function requireRole(role: UserRole) {
  return (await requirePrincipal(role)).session
}

export async function requireFacility() {
  const { session, facility } = await requirePrincipal("facility")

  if (!facility) {
    if (await denyingARender()) redirect("/login")
    throw new AccessDeniedError(
      "Your account isn't linked to a facility yet. Contact your administrator.",
    )
  }

  return { ...session, facility }
}

export async function requireVendor() {
  const { session, vendor } = await requirePrincipal("vendor")

  if (!vendor) {
    if (await denyingARender()) redirect("/login")
    throw new AccessDeniedError(
      "Your account isn't linked to a vendor yet. Contact your administrator.",
    )
  }

  return { ...session, vendor }
}

export async function requireAdmin() {
  return requireRole("admin")
}

const RESET_REQUEST_LIMIT = 5
const RESET_SUBMIT_LIMIT = 10
const VERIFY_RESEND_LIMIT = 3
const ONE_MINUTE = 60_000

export async function requestPasswordReset(email: string) {
  const { success } = rateLimit(
    `pwreset:${await clientIp()}`,
    RESET_REQUEST_LIMIT,
    ONE_MINUTE,
  )
  if (!success) {
    return
  }
  await auth.api.requestPasswordReset({
    body: { email, redirectTo: "/reset-password" },
  })
}

export async function resetPassword(token: string, newPassword: string) {
  const { success } = rateLimit(
    `pwsubmit:${await clientIp()}`,
    RESET_SUBMIT_LIMIT,
    ONE_MINUTE,
  )
  if (!success) {
    throw new Error("Too many attempts — please wait a minute and try again.")
  }
  await auth.api.resetPassword({
    body: { token, newPassword },
  })
}

export async function resendVerificationEmail(email: string) {
  const { success } = rateLimit(
    `verifyresend:${await clientIp()}`,
    VERIFY_RESEND_LIMIT,
    ONE_MINUTE,
  )
  if (!success) return

  try {
    await auth.api.sendVerificationEmail({
      body: { email, callbackURL: "/dashboard" },
    })
  } catch (err) {
    console.error("[resendVerificationEmail]", err)
  }
}
