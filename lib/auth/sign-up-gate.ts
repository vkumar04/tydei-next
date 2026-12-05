import { APIError } from "better-auth/api"
import { prisma } from "@/lib/db"
import { insensitiveEquals } from "@/lib/db/insensitive-equals"
import { SIGN_UP_INVITATION_HEADER } from "@/lib/auth/sign-up-invitation"

const SIGN_UP_EMAIL_SUFFIX = "/sign-up/email"
const APPROVALS = Symbol.for("tydei.signUpApprovals")

type ApprovalGlobal = typeof globalThis & { [APPROVALS]?: Map<string, number> }

function approvals(): Map<string, number> {
  const g = globalThis as ApprovalGlobal
  g[APPROVALS] ??= new Map()
  return g[APPROVALS]
}

function approvalKey(email: string): string {
  return email.trim().toLowerCase()
}

export async function hasOpenInvitation(
  invitationId: string,
  email: string,
  now: Date = new Date(),
): Promise<boolean> {
  const invitation = await prisma.invitation.findFirst({
    where: {
      id: invitationId,
      email: insensitiveEquals(approvalKey(email)),
      status: "pending",
      expiresAt: { gt: now },
    },
    select: { id: true },
  })
  return invitation !== null
}

export function isSignUpEmailRequest(url: string): boolean {
  return new URL(url).pathname.replace(/\/+$/, "").endsWith(SIGN_UP_EMAIL_SUFFIX)
}

export function isSignUpRequest(request: Request | undefined): boolean {
  return request !== undefined && isSignUpEmailRequest(request.url)
}

export function signUpEmailFromBody(text: string): string | null {
  try {
    const body: unknown = JSON.parse(text)
    if (body && typeof body === "object" && "email" in body && typeof body.email === "string") {
      const email = body.email.trim()
      return email.length > 0 ? email : null
    }
    return null
  } catch {
    return null
  }
}

export async function withSignUpApproval<T>(email: string, fn: () => Promise<T>): Promise<T> {
  const key = approvalKey(email)
  const map = approvals()
  map.set(key, (map.get(key) ?? 0) + 1)
  try {
    return await fn()
  } finally {
    const left = (map.get(key) ?? 1) - 1
    if (left <= 0) map.delete(key)
    else map.set(key, left)
  }
}

export async function forwardSignUp(
  text: string,
  headers: Headers,
  forward: () => Promise<Response>,
): Promise<Response> {
  const email = signUpEmailFromBody(text) ?? ""
  const invitationId = headers.get(SIGN_UP_INVITATION_HEADER)?.trim() ?? ""
  if (email && (await hasOpenInvitation(invitationId, email))) {
    return withSignUpApproval(email, forward)
  }
  return forward()
}

export function assertUserCreateApproved(email: string): void {
  if (approvals().has(approvalKey(email))) return
  throw new APIError("FORBIDDEN", { message: "Sign-up needs the invitation link" })
}
