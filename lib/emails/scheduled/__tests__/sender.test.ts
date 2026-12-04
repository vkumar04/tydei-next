import { afterEach, describe, expect, it, vi } from "vitest"
import { EmailSendError } from "@/lib/email"
import {
  createScheduledSender,
  idempotencyKeyFor,
  RESEND_IDEMPOTENCY_KEY_MAX,
} from "@/lib/emails/scheduled/sender"
import type { ScheduledEmailDeps, ScheduledEmailJob } from "@/lib/emails/scheduled/types"
import { memoryClaimStore } from "./memory-claims"

vi.mock("@/lib/email", async () => {
  class EmailSendError extends Error {
    readonly code: string | null
    readonly statusCode: number | null
    constructor(detail: string, code: string | null = null, statusCode: number | null = null) {
      super(`Email could not be sent: ${detail}`)
      this.name = "EmailSendError"
      this.code = code
      this.statusCode = statusCode
    }
  }
  return { EmailSendError, sendEmail: vi.fn() }
})

const NOW = new Date("2026-12-07T14:00:00Z")

function job(n: number, overrides: Partial<ScheduledEmailJob> = {}): ScheduledEmailJob {
  return {
    kind: "alert",
    key: `alert:facility:f1:k${n}`,
    recipientId: `user-${n}`,
    to: `user${n}@example.com`,
    render: async () => ({ subject: `s${n}`, html: `<p>${n}</p>`, text: `${n}` }),
    ...overrides,
  }
}

function deps(overrides: Partial<ScheduledEmailDeps> = {}) {
  let t = 0
  const sleeps: number[] = []
  const d: ScheduledEmailDeps = {
    send: vi.fn(async () => ({ id: "e" })),
    claims: memoryClaimStore(),
    sleep: async (ms) => {
      sleeps.push(ms)
      t += ms
    },
    clock: () => t,
    minIntervalMs: 250,
    ...overrides,
  }
  return { d, sleeps }
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe("scheduled sender", () => {
  it("sends once with an idempotency key and kind tag, then skips the claimed key", async () => {
    const { d } = deps()
    const sender = createScheduledSender(d, NOW)
    expect(await sender.deliver(job(1))).toBe("sent")
    expect(await sender.deliver(job(1))).toBe("skipped")
    expect(d.send).toHaveBeenCalledTimes(1)
    expect(d.send).toHaveBeenCalledWith(
      expect.objectContaining({
        to: "user1@example.com",
        idempotencyKey: "alert:alert:facility:f1:k1:user-1",
        tags: [{ name: "kind", value: "alert" }],
      }),
    )
  })

  it("two overlapping runs send once", async () => {
    const claims = memoryClaimStore()
    const a = deps({ claims })
    const b = deps({ claims })
    const runA = createScheduledSender(a.d, NOW)
    const runB = createScheduledSender(b.d, NOW)
    const outcomes = await Promise.all([runA.deliver(job(1)), runB.deliver(job(1))])
    expect(outcomes.sort()).toEqual(["sent", "skipped"])
    expect(
      (a.d.send as ReturnType<typeof vi.fn>).mock.calls.length +
        (b.d.send as ReturnType<typeof vi.fn>).mock.calls.length,
    ).toBe(1)
  })

  it("a Resend failure releases the claim, logs no address, and the next run retries", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined)
    const claims = memoryClaimStore()
    const send = vi.fn(async (input: { to: string }) => {
      if (input.to === "user1@example.com") {
        throw new EmailSendError("boom user1@example.com", "application_error", 500)
      }
      return { id: "ok" }
    })
    const { d } = deps({ claims, send })
    const sender = createScheduledSender(d, NOW)
    expect(await sender.deliver(job(1))).toBe("failed")
    expect(await sender.deliver(job(2))).toBe("sent")
    expect(claims.rows.size).toBe(1)
    const logged = JSON.stringify(consoleError.mock.calls)
    expect(logged).not.toContain("@example.com")
    expect(logged).toContain("[scheduled-emails:alert]")

    send.mockImplementation(async () => ({ id: "ok" }))
    const nextRun = createScheduledSender(deps({ claims, send }).d, new Date(NOW.getTime() + 3_600_000))
    expect(await nextRun.deliver(job(1))).toBe("sent")
  })

  it("stops the run on a 429 and leaves the rest unclaimed", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined)
    const claims = memoryClaimStore()
    const send = vi
      .fn()
      .mockResolvedValueOnce({ id: "1" })
      .mockRejectedValueOnce(new EmailSendError("slow down", "rate_limit_exceeded", 429))
    const { d } = deps({ claims, send })
    const sender = createScheduledSender(d, NOW)
    expect(await sender.deliver(job(1))).toBe("sent")
    expect(await sender.deliver(job(2))).toBe("rate_limited")
    expect(await sender.deliver(job(3))).toBe("rate_limited")
    expect(sender.stopped).toBe(true)
    expect(send).toHaveBeenCalledTimes(2)
    expect([...claims.rows.values()].map((r) => r.key)).toEqual(["alert:facility:f1:k1"])
  })

  it("paces sends below the Resend rate limit", async () => {
    const { d, sleeps } = deps()
    const sender = createScheduledSender(d, NOW)
    for (let i = 0; i < 4; i += 1) await sender.deliver(job(i))
    expect(sleeps).toEqual([250, 250, 250])
  })

  it("treats a reused idempotency key as already sent", async () => {
    const claims = memoryClaimStore()
    const send = vi
      .fn()
      .mockRejectedValueOnce(new EmailSendError("used", "invalid_idempotent_request", 409))
    const { d } = deps({ claims, send })
    const sender = createScheduledSender(d, NOW)
    expect(await sender.deliver(job(1, { alsoRecord: ["x"] }))).toBe("sent")
    expect([...claims.rows.values()].every((r) => r.sentAt !== null)).toBe(true)
    expect(claims.rows.size).toBe(2)
  })

  it("keeps idempotency keys within Resend's limit", () => {
    expect(idempotencyKeyFor("renewal", "renewal:c1:2027-01-01T00:00:00.000Z:30", "u1")).toBe(
      "renewal:renewal:c1:2027-01-01T00:00:00.000Z:30:u1",
    )
    const long = idempotencyKeyFor("alert", "k".repeat(400), "u1")
    expect(long.length).toBeLessThanOrEqual(RESEND_IDEMPOTENCY_KEY_MAX)
    expect(long).toBe(idempotencyKeyFor("alert", "k".repeat(400), "u1"))
  })

  it("reclaims a claim left unsent for over an hour", async () => {
    const claims = memoryClaimStore()
    await claims.claim("alert", "alert:facility:f1:k1", "user-1", new Date(NOW.getTime() - 2 * 3_600_000))
    const { d } = deps({ claims })
    expect(await createScheduledSender(d, NOW).deliver(job(1))).toBe("sent")
  })
})
