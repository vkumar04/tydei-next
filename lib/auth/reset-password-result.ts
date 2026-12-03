import { APIError } from "better-auth/api"

export type ResetPasswordFailureReason =
  | "invalid_token"
  | "invalid_password"
  | "rate_limited"
  | "failed"

export type ResetPasswordResult =
  | { ok: true }
  | { ok: false; reason: ResetPasswordFailureReason; error: string }

export const RESET_LINK_INVALID_MESSAGE =
  "This reset link has expired or has already been used. Request a new one."

const PASSWORD_CODES = new Set([
  "INVALID_PASSWORD",
  "PASSWORD_TOO_SHORT",
  "PASSWORD_TOO_LONG",
])

const TOKEN_CODES = new Set(["INVALID_TOKEN", "USER_NOT_FOUND"])

function apiErrorCode(err: APIError): string | undefined {
  const body: unknown = err.body
  if (typeof body === "object" && body !== null && "code" in body) {
    const code = body.code
    return typeof code === "string" ? code : undefined
  }
  return undefined
}

export function resetPasswordFailure(err: unknown): ResetPasswordResult {
  if (err instanceof APIError) {
    const code = apiErrorCode(err)
    if (code && TOKEN_CODES.has(code)) {
      return { ok: false, reason: "invalid_token", error: RESET_LINK_INVALID_MESSAGE }
    }
    if (code && PASSWORD_CODES.has(code)) {
      return {
        ok: false,
        reason: "invalid_password",
        error: err.message || "That password isn't allowed. Choose a different one.",
      }
    }
  }
  console.error("[resetPassword]", err)
  return {
    ok: false,
    reason: "failed",
    error: "We couldn't reset your password. Please try again.",
  }
}
