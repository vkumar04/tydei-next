import { beforeEach, describe, expect, it, vi } from "vitest"

const trackEmailDelivery = vi.hoisted(() => vi.fn())
const rateLimit = vi.hoisted(() => vi.fn(() => ({ success: true })))

vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers()) }))
vi.mock("next/server", () => ({ connection: vi.fn(async () => undefined) }))
vi.mock("@/lib/auth-server", () => ({
  auth: {
    api: {
      requestPasswordReset: vi.fn(async () => ({ status: true })),
      sendVerificationEmail: vi.fn(async () => ({ status: true })),
    },
  },
}))
vi.mock("@/lib/emails/auth-delivery", () => ({ trackEmailDelivery }))
vi.mock("@/lib/rate-limit", () => ({ rateLimit }))
vi.mock("@/lib/actions/request-ip", () => ({ clientIp: vi.fn(async () => "127.0.0.1") }))
vi.mock("@/lib/auth/principal", () => ({ resolvePrincipal: vi.fn() }))

import { requestPasswordReset, resendVerificationEmail } from "@/lib/actions/auth"
import { maskEmail } from "@/lib/auth/invitation-expiry"

beforeEach(() => {
  vi.clearAllMocks()
  rateLimit.mockReturnValue({ success: true })
})

describe("public auth email actions do not reveal whether an account exists", () => {
  it.each([
    ["requestPasswordReset", requestPasswordReset],
    ["resendVerificationEmail", resendVerificationEmail],
  ] as const)("%s returns sent whether or not the email was delivered", async (_name, action) => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined)
    trackEmailDelivery.mockImplementation(async (fn: () => Promise<unknown>) => {
      await fn()
      return { emailFailed: true }
    })
    expect(await action("real-user@example.com")).toBe("sent")
    expect(consoleError).toHaveBeenCalled()
    consoleError.mockClear()

    trackEmailDelivery.mockImplementation(async (fn: () => Promise<unknown>) => {
      await fn()
      return { emailFailed: false }
    })
    expect(await action("nobody@example.com")).toBe("sent")
    expect(consoleError).not.toHaveBeenCalled()
    consoleError.mockRestore()
  })

  it("still reports rate limiting", async () => {
    rateLimit.mockReturnValue({ success: false })
    expect(await requestPasswordReset("someone@example.com")).toBe("rate_limited")
  })
})

describe("maskEmail", () => {
  it("hides the local part of the invited address", () => {
    expect(maskEmail("jane.doe@example.com")).toBe("j•••e@example.com")
    expect(maskEmail("jd@example.com")).toBe("j•••@example.com")
    expect(maskEmail("bad")).toBe("•••")
  })
})
