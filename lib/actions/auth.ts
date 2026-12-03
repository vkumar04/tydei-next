"use server"

import { headers } from "next/headers"
import { redirect } from "next/navigation"
import { after, connection } from "next/server"
import { auth } from "@/lib/auth-server"
import { resolvePrincipal, type PrincipalDenial } from "@/lib/auth/principal"
import { loginPathFor, loginReasonMessage } from "@/lib/auth/login-reason"
import { rateLimit } from "@/lib/rate-limit"
import { clientIp } from "@/lib/actions/request-ip"
import type { UserRole } from "@/lib/generated/prisma/client"
import { roleConfig } from "@/lib/constants"
import { AccessDeniedError } from "@/lib/auth/access-denied"
import {
  resetPasswordFailure,
  type ResetPasswordResult,
} from "@/lib/auth/reset-password-result"
import { trackEmailDelivery } from "@/lib/emails/auth-delivery"
import type { AuthEmailRequestStatus } from "@/lib/emails/auth-delivery-status"

async function denyingARender(): Promise<boolean> {
  return !(await headers()).has("next-action")
}

const NO_ORGANIZATION_PATH = "/no-organization"

const SESSION_EXPIRED_MESSAGE = "Your session has expired. Please sign in again."

async function denyPrincipal(denial: PrincipalDenial): Promise<never> {
  if (denial === "signed_out") {
    if (await denyingARender()) redirect("/login")
    throw new AccessDeniedError(SESSION_EXPIRED_MESSAGE)
  }
  if (await denyingARender()) redirect(loginPathFor(denial))
  throw new AccessDeniedError(loginReasonMessage(denial) ?? SESSION_EXPIRED_MESSAGE)
}

async function loadPrincipal() {
  await connection()
  const { principal, denial } = await resolvePrincipal()
  if (!principal) return denyPrincipal(denial)
  return principal
}

export async function requireAuth() {
  return (await loadPrincipal()).session
}

async function requirePrincipal(role: UserRole) {
  const principal = await loadPrincipal()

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
    if (await denyingARender()) redirect(NO_ORGANIZATION_PATH)
    throw new AccessDeniedError(
      "Your account isn't linked to a facility yet. Contact your administrator.",
    )
  }

  return { ...session, facility }
}

export async function requireVendor() {
  const { session, vendor } = await requirePrincipal("vendor")

  if (!vendor) {
    if (await denyingARender()) redirect(NO_ORGANIZATION_PATH)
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

export async function requestPasswordReset(
  email: string,
): Promise<AuthEmailRequestStatus> {
  const { success } = rateLimit(
    `pwreset:${await clientIp()}`,
    RESET_REQUEST_LIMIT,
    ONE_MINUTE,
  )
  if (!success) {
    return "rate_limited"
  }
  after(async () => {
    try {
      const { emailFailed } = await trackEmailDelivery(() =>
        auth.api.requestPasswordReset({
          body: { email, redirectTo: "/reset-password" },
        }),
      )
      if (emailFailed) console.error("[requestPasswordReset] reset email was not delivered")
    } catch (err) {
      console.error("[requestPasswordReset]", err)
    }
  })
  return "sent"
}

export async function resetPassword(
  token: string,
  newPassword: string,
): Promise<ResetPasswordResult> {
  const { success } = rateLimit(
    `pwsubmit:${await clientIp()}`,
    RESET_SUBMIT_LIMIT,
    ONE_MINUTE,
  )
  if (!success) {
    return {
      ok: false,
      reason: "rate_limited",
      error: "Too many attempts — please wait a minute and try again.",
    }
  }
  try {
    await auth.api.resetPassword({
      body: { token, newPassword },
    })
    return { ok: true }
  } catch (err) {
    return resetPasswordFailure(err)
  }
}

export async function resendVerificationEmail(
  email: string,
): Promise<AuthEmailRequestStatus> {
  const { success } = rateLimit(
    `verifyresend:${await clientIp()}`,
    VERIFY_RESEND_LIMIT,
    ONE_MINUTE,
  )
  if (!success) return "rate_limited"

  after(async () => {
    try {
      const { emailFailed } = await trackEmailDelivery(() =>
        auth.api.sendVerificationEmail({
          body: { email, callbackURL: "/dashboard" },
        }),
      )
      if (emailFailed) console.error("[resendVerificationEmail] verification email was not delivered")
    } catch (err) {
      console.error("[resendVerificationEmail]", err)
    }
  })
  return "sent"
}
