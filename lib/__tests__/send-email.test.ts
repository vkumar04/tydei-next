import { afterEach, describe, expect, it, vi } from "vitest"

const resendSend = vi.hoisted(() => vi.fn())

vi.mock("resend", () => ({
  Resend: class {
    emails = { send: resendSend }
  },
}))

import { EmailSendError, sendEmail } from "@/lib/email"

afterEach(() => {
  vi.restoreAllMocks()
  resendSend.mockReset()
})

describe("sendEmail", () => {
  it("passes the idempotency key, tags and attachments to Resend", async () => {
    resendSend.mockResolvedValue({ data: { id: "e1" }, error: null })
    await sendEmail({
      to: "someone@example.com",
      subject: "Hello",
      html: "<p>hi</p>",
      idempotencyKey: "alert:claim-1",
      tags: [{ name: "kind", value: "alert" }],
      attachments: [{ filename: "a.pdf", content: Buffer.from("x") }],
    })
    expect(resendSend).toHaveBeenCalledWith(
      expect.objectContaining({
        to: "someone@example.com",
        tags: [{ name: "kind", value: "alert" }],
        attachments: [{ filename: "a.pdf", content: Buffer.from("x") }],
      }),
      { idempotencyKey: "alert:claim-1" },
    )
  })

  it("sends no idempotency options, tags or attachments when none are given", async () => {
    resendSend.mockResolvedValue({ data: { id: "e1" }, error: null })
    await sendEmail({ to: "someone@example.com", subject: "Hello", html: "<p>hi</p>" })
    const [payload, options] = resendSend.mock.calls[0]
    expect(payload).not.toHaveProperty("tags")
    expect(payload).not.toHaveProperty("attachments")
    expect(options).toBeUndefined()
  })

  it("logs the error code, status and kind on failure, never the subject or the address", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined)
    resendSend.mockResolvedValue({
      data: null,
      error: {
        name: "validation_error",
        statusCode: 422,
        message: "Invalid `to` field: someone@example.com",
      },
    })
    const err = await sendEmail({
      to: "someone@example.com",
      subject: 'Contract "Secret Renewal" expires in 20 days',
      html: "<p>hi</p>",
      tags: [{ name: "kind", value: "renewal" }],
    }).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(EmailSendError)
    expect(err).toMatchObject({ code: "validation_error", statusCode: 422 })
    const logged = JSON.stringify(consoleError.mock.calls)
    expect(logged).toContain("validation_error")
    expect(logged).toContain("renewal")
    expect(logged).not.toContain("Secret Renewal")
    expect(logged).not.toContain("@example.com")
  })
})
