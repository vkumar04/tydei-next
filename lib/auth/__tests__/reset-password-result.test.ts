import { describe, it, expect, vi } from "vitest"
import { APIError } from "better-auth/api"
import {
  RESET_LINK_INVALID_MESSAGE,
  resetPasswordFailure,
} from "@/lib/auth/reset-password-result"
import {
  ORGANIZATION_INVITATION_EXPIRES_IN_SECONDS,
  invitationLifetimeLabel,
} from "@/lib/auth/invitation-expiry"

describe("resetPasswordFailure", () => {
  it("maps an invalid or used token to a clear link message", () => {
    const err = new APIError("BAD_REQUEST", { message: "Invalid token", code: "INVALID_TOKEN" })
    expect(resetPasswordFailure(err)).toEqual({
      ok: false,
      reason: "invalid_token",
      error: RESET_LINK_INVALID_MESSAGE,
    })
  })

  it("passes a password policy message through", () => {
    const err = new APIError("BAD_REQUEST", {
      message: "Password too short",
      code: "PASSWORD_TOO_SHORT",
    })
    expect(resetPasswordFailure(err)).toMatchObject({
      reason: "invalid_password",
      error: "Password too short",
    })
  })

  it("falls back to a generic message for anything else", () => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    expect(resetPasswordFailure(new Error("db down"))).toMatchObject({
      reason: "failed",
    })
  })
})

describe("invitationLifetimeLabel", () => {
  it("describes the configured organization invitation lifetime", () => {
    expect(ORGANIZATION_INVITATION_EXPIRES_IN_SECONDS).toBe(48 * 3600)
    expect(invitationLifetimeLabel()).toBe("48 hours")
  })

  it("switches to days for longer lifetimes", () => {
    expect(invitationLifetimeLabel(7 * 24 * 3600)).toBe("7 days")
  })
})
