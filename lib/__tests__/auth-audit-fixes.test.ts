import { describe, expect, it, vi, beforeEach } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"

const ROOT = join(import.meta.dirname, "..", "..")

interface ResolvedOptions {
  user?: {
    changeEmail?: {
      enabled?: boolean
      sendChangeEmailConfirmation?: unknown
    }
  }
  emailVerification?: { sendOnSignIn?: boolean; sendVerificationEmail?: unknown }
  emailAndPassword?: { requireEmailVerification?: boolean }
  plugins?: { id?: string }[]
}

async function options(): Promise<ResolvedOptions> {
  const { auth } = await import("@/lib/auth-server")
  return auth.options as unknown as ResolvedOptions
}

describe("changeEmail is enabled and double-gated", () => {
  it("user.changeEmail.enabled is true", async () => {
    const o = await options()
    expect(
      o.user?.changeEmail?.enabled,
      `user.changeEmail.enabled is not true — the Change email button in Settings → Profile will fail with CHANGE_EMAIL_DISABLED.`,
    ).toBe(true)
  })

  it("sendChangeEmailConfirmation gates the change on the CURRENT address", async () => {
    const o = await options()
    expect(
      typeof o.user?.changeEmail?.sendChangeEmailConfirmation,
      `sendChangeEmailConfirmation is missing — an email change would only require access to a live session, not to the current inbox.`,
    ).toBe("function")
  })
})

describe("verification lockout has an escape hatch", () => {
  it("sendOnSignIn re-sends the link on a sign-in attempt", async () => {
    const o = await options()
    expect(
      o.emailVerification?.sendOnSignIn,
      `emailVerification.sendOnSignIn is not true — a user who loses the verification email can never sign in again.`,
    ).toBe(true)
    expect(typeof o.emailVerification?.sendVerificationEmail).toBe("function")
  })

  it("requireEmailVerification is still on (the reason the hatch matters)", async () => {
    const o = await options()
    expect(o.emailAndPassword?.requireEmailVerification).toBe(true)
  })
})

describe("invitation delivery stays wired", () => {
  it("sendInvitationEmail is configured on the organization plugin", () => {
    const authServerSrc = readFileSync(join(ROOT, "lib", "auth-server.ts"), "utf8")
    expect(
      /sendInvitationEmail\s*:/.test(authServerSrc),
      `better-auth only mails invitations when this option is present. Without it, createInvitation writes a row and sends NOTHING.`,
    ).toBe(true)
  })

  it("the invite link points at a route that exists", () => {
    const authServerSrc = readFileSync(join(ROOT, "lib", "auth-server.ts"), "utf8")
    const match = authServerSrc.match(/inviteUrl:\s*`\$\{appUrl\}([^`]*)`/)
    expect(match, "could not find the invite URL template").toBeTruthy()
    const path = match![1]
    expect(path.startsWith("/accept-invitation")).toBe(true)
    expect(() =>
      readFileSync(join(ROOT, "app", "(auth)", "accept-invitation", "page.tsx")),
    ).not.toThrow()
  })
})

describe("unauthenticated auth actions are rate limited", () => {
  const authActionsSrc = readFileSync(join(ROOT, "lib", "actions", "auth.ts"), "utf8")

  it.each([
    ["requestPasswordReset", "pwreset:"],
    ["resetPassword", "pwsubmit:"],
    ["resendVerificationEmail", "verifyresend:"],
  ])("%s applies its own limiter", (fn, keyPrefix) => {
    const body = authActionsSrc.slice(
      authActionsSrc.indexOf(`export async function ${fn}`),
    )
    const nextExport = body.indexOf("export async function", 1)
    const scoped = nextExport === -1 ? body : body.slice(0, nextExport)
    expect(scoped.includes("rateLimit("), `${fn} has no rate limit`).toBe(true)
    expect(scoped.includes(keyPrefix), `${fn} limiter key changed`).toBe(true)
  })

  it("invitations are capped per organization", () => {
    const settingsSrc = readFileSync(join(ROOT, "lib", "actions", "settings.ts"), "utf8")
    expect(settingsSrc).toContain("INVITE_LIMIT_PER_HOUR")
    const guards = settingsSrc.match(/withinInviteLimit/g) ?? []
    expect(guards.length, "expected both invite actions to be guarded").toBeGreaterThanOrEqual(4)
  })
})

describe("rate limiter behaviour", () => {
  beforeEach(() => {
    vi.resetModules()
  })

  it("blocks past the limit inside the window and keys are independent", async () => {
    const { rateLimit } = await import("@/lib/rate-limit")
    const key = `test-${Math.random()}`
    for (let i = 0; i < 5; i++) {
      expect(rateLimit(key, 5, 60_000).success, `call ${i + 1} should pass`).toBe(true)
    }
    expect(rateLimit(key, 5, 60_000).success, "6th call should be blocked").toBe(false)

    expect(rateLimit(`${key}-other`, 5, 60_000).success).toBe(true)
  })
})

describe("dead code removed", () => {
  it("sendReportEmail is gone (it had zero callers)", () => {
    const emailSrc = readFileSync(join(ROOT, "lib", "email.ts"), "utf8")
    expect(/export\s+async\s+function\s+sendReportEmail/.test(emailSrc)).toBe(false)
  })
})
