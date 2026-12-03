import { describe, it, expect, vi, beforeEach } from "vitest"
import {
  deliverAuthEmail,
  trackEmailDelivery,
  type AuthEmailPayload,
  type EmailSender,
} from "@/lib/emails/auth-delivery"

const payload: AuthEmailPayload = {
  from: "TYDEi <noreply@example.com>",
  to: "invitee@example.com",
  subject: "Hello",
  html: "<p>Hello</p>",
  text: "Hello",
}

function senderReturning(
  result: Awaited<ReturnType<EmailSender["emails"]["send"]>>,
): EmailSender {
  return { emails: { send: vi.fn().mockResolvedValue(result) } }
}

describe("deliverAuthEmail", () => {
  beforeEach(() => {
    vi.spyOn(console, "error").mockImplementation(() => {})
  })

  it("reports success when Resend returns no error", async () => {
    const { result, emailFailed } = await trackEmailDelivery(() =>
      deliverAuthEmail(senderReturning({ error: null }), "[t]", async () => payload, {}),
    )
    expect(result).toBe(true)
    expect(emailFailed).toBe(false)
  })

  it("logs and records a failure when Resend returns { error }", async () => {
    const { result, emailFailed } = await trackEmailDelivery(() =>
      deliverAuthEmail(
        senderReturning({ error: { message: "domain not verified", name: "validation_error" } }),
        "[t]",
        async () => payload,
        { userId: "u1" },
      ),
    )
    expect(result).toBe(false)
    expect(emailFailed).toBe(true)
    expect(console.error).toHaveBeenCalledWith(
      "[t]",
      expect.objectContaining({ message: "domain not verified" }),
      { userId: "u1" },
    )
  })

  it("records a failure when the send throws", async () => {
    const sender: EmailSender = {
      emails: { send: vi.fn().mockRejectedValue(new Error("network down")) },
    }
    const { emailFailed } = await trackEmailDelivery(() =>
      deliverAuthEmail(sender, "[t]", async () => payload, {}),
    )
    expect(emailFailed).toBe(true)
  })

  it("records a failure when email delivery is not configured", async () => {
    const { emailFailed } = await trackEmailDelivery(() =>
      deliverAuthEmail(null, "[t]", async () => payload, {}),
    )
    expect(emailFailed).toBe(true)
  })

  it("keeps concurrent tracked requests isolated", async () => {
    const [failed, ok] = await Promise.all([
      trackEmailDelivery(() =>
        deliverAuthEmail(
          senderReturning({ error: { message: "boom" } }),
          "[t]",
          async () => payload,
          {},
        ),
      ),
      trackEmailDelivery(() =>
        deliverAuthEmail(senderReturning({ error: null }), "[t]", async () => payload, {}),
      ),
    ])
    expect(failed.emailFailed).toBe(true)
    expect(ok.emailFailed).toBe(false)
  })

  it("does not throw when called outside a tracked request", async () => {
    await expect(
      deliverAuthEmail(senderReturning({ error: { message: "boom" } }), "[t]", async () => payload, {}),
    ).resolves.toBe(false)
  })
})
