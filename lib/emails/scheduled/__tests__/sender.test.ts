import { afterEach, describe, expect, it, vi } from "vitest"
import { EmailSendError, type SendEmailInput } from "@/lib/email"
import { createScheduledSender, idempotencyKeyFor } from "@/lib/emails/scheduled/sender"
import {
  ALERT_CLAIM_LAPSE_MS,
  STALE_CLAIM_MS,
  type ScheduledEmailDeps,
  type ScheduledEmailJob,
} from "@/lib/emails/scheduled/types"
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

const T0 = new Date("2026-12-07T14:00:00Z").getTime()
const DAY = 24 * 60 * 60 * 1000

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

function harness(overrides: Partial<ScheduledEmailDeps> = {}, start = T0) {
  const time = { t: start }
  const sleeps: number[] = []
  const clock = () => time.t
  const d: ScheduledEmailDeps = {
    send: vi.fn(async () => ({ id: "e" })),
    claims: memoryClaimStore(clock),
    sleep: async (ms) => {
      sleeps.push(ms)
      time.t += ms
    },
    clock,
    minIntervalMs: 250,
    budgetMs: 150_000,
    maxSends: 500,
    ...overrides,
  }
  return { d, sleeps, time }
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe("scheduled sender", () => {
  it("sends once with a claim-scoped idempotency key and kind tag, then skips the claimed key", async () => {
    const { d } = harness()
    const sender = createScheduledSender(d)
    expect(await sender.deliver(job(1))).toBe("sent")
    expect(await sender.deliver(job(1))).toBe("skipped")
    expect(d.send).toHaveBeenCalledTimes(1)
    expect(d.send).toHaveBeenCalledWith(
      expect.objectContaining({
        to: "user1@example.com",
        idempotencyKey: "alert:claim-1",
        tags: [{ name: "kind", value: "alert" }],
      }),
    )
    expect(idempotencyKeyFor("renewal", "c".repeat(25)).length).toBeLessThanOrEqual(256)
  })

  it("two overlapping runs send once", async () => {
    const clock = () => T0
    const claims = memoryClaimStore(clock)
    const a = harness({ claims })
    const b = harness({ claims })
    const outcomes = await Promise.all([
      createScheduledSender(a.d).deliver(job(1)),
      createScheduledSender(b.d).deliver(job(1)),
    ])
    expect(outcomes.sort()).toEqual(["sent", "skipped"])
    expect(
      (a.d.send as ReturnType<typeof vi.fn>).mock.calls.length +
        (b.d.send as ReturnType<typeof vi.fn>).mock.calls.length,
    ).toBe(1)
  })

  it("a 4xx Resend refusal releases the claim, logs no address, and the retry uses a fresh idempotency key", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined)
    const send = vi.fn(async (input: SendEmailInput) => {
      if (input.to === "user1@example.com") {
        throw new EmailSendError("boom user1@example.com", "validation_error", 422)
      }
      return { id: "ok" }
    })
    const { d } = harness({ send })
    const sender = createScheduledSender(d)
    expect(await sender.deliver(job(1))).toBe("failed")
    expect(await sender.deliver(job(2))).toBe("sent")
    const memory = d.claims as ReturnType<typeof memoryClaimStore>
    expect(memory.rows.size).toBe(1)
    const logged = JSON.stringify(consoleError.mock.calls)
    expect(logged).not.toContain("@example.com")
    expect(logged).toContain("[scheduled-emails:alert]")

    send.mockImplementation(async () => ({ id: "ok" }))
    expect(await createScheduledSender(d).deliver(job(1))).toBe("sent")
    const keys = send.mock.calls
      .filter(([input]) => input.to === "user1@example.com")
      .map(([input]) => input.idempotencyKey)
    expect(new Set(keys).size).toBe(2)
  })

  it.each([
    ["a 5xx", () => new EmailSendError("upstream", "application_error", 500)],
    ["a missing status", () => new EmailSendError("socket hang up", "application_error", null)],
    ["a network error", () => new Error("timeout")],
  ])("keeps the claim after %s so the stale reclaim retries with the same key", async (_label, makeError) => {
    vi.spyOn(console, "error").mockImplementation(() => undefined)
    const send = vi.fn().mockRejectedValueOnce(makeError()).mockResolvedValue({ id: "ok" })
    const { d, time } = harness({ send })
    expect(await createScheduledSender(d).deliver(job(1))).toBe("failed")
    const memory = d.claims as ReturnType<typeof memoryClaimStore>
    const row = [...memory.rows.values()][0]
    expect(row.sentAt).toBeNull()
    expect(await createScheduledSender(d).deliver(job(1))).toBe("skipped")
    time.t += STALE_CLAIM_MS + 1000
    expect(await createScheduledSender(d).deliver(job(1))).toBe("sent")
    const keys = send.mock.calls.map(([input]) => (input as SendEmailInput).idempotencyKey)
    expect(keys).toEqual([keys[0], keys[0]])
  })

  it("releases the claim when rendering fails before anything is sent", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined)
    const { d } = harness()
    const outcome = await createScheduledSender(d).deliver(
      job(1, { render: async () => Promise.reject(new Error("template broke")) }),
    )
    expect(outcome).toBe("failed")
    expect((d.claims as ReturnType<typeof memoryClaimStore>).rows.size).toBe(0)
    expect(d.send).not.toHaveBeenCalled()
  })

  it("measures the time budget from the start time it is given", async () => {
    vi.spyOn(console, "info").mockImplementation(() => undefined)
    const { d, time } = harness({ budgetMs: 150_000 })
    const sender = createScheduledSender(d, time.t - 149_000)
    expect(await sender.deliver(job(1))).toBe("sent")
    time.t += 1000
    expect(await sender.deliver(job(2))).toBe("stopped")
    expect(sender.stopReason).toBe("budget")
  })

  it("stops the run on a 429 and leaves the rest unclaimed", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined)
    const send = vi
      .fn()
      .mockResolvedValueOnce({ id: "1" })
      .mockRejectedValueOnce(new EmailSendError("slow down", "rate_limit_exceeded", 429))
    const { d } = harness({ send })
    const sender = createScheduledSender(d)
    expect(await sender.deliver(job(1))).toBe("sent")
    expect(await sender.deliver(job(2))).toBe("stopped")
    expect(await sender.deliver(job(3))).toBe("stopped")
    expect(sender.stopReason).toBe("rate_limited")
    expect(send).toHaveBeenCalledTimes(2)
    const memory = d.claims as ReturnType<typeof memoryClaimStore>
    expect([...memory.rows.values()].map((r) => r.key)).toEqual(["alert:facility:f1:k1"])
  })

  it("paces sends below the Resend rate limit", async () => {
    const { d, sleeps } = harness()
    const sender = createScheduledSender(d)
    for (let i = 0; i < 4; i += 1) await sender.deliver(job(i))
    expect(sleeps).toEqual([250, 250, 250])
  })

  it("stops after the per-run send cap and leaves the rest unclaimed", async () => {
    vi.spyOn(console, "info").mockImplementation(() => undefined)
    const { d } = harness({ maxSends: 2 })
    const sender = createScheduledSender(d)
    expect(await sender.deliver(job(1))).toBe("sent")
    expect(await sender.deliver(job(2))).toBe("sent")
    expect(await sender.deliver(job(3))).toBe("stopped")
    expect(sender.stopReason).toBe("budget")
    expect((d.claims as ReturnType<typeof memoryClaimStore>).rows.size).toBe(2)
  })

  it("stops once the time budget is spent", async () => {
    vi.spyOn(console, "info").mockImplementation(() => undefined)
    const { d, time } = harness({ budgetMs: 150_000 })
    const sender = createScheduledSender(d)
    expect(await sender.deliver(job(1))).toBe("sent")
    time.t += 150_000
    expect(await sender.deliver(job(2))).toBe("stopped")
    expect(sender.stopReason).toBe("budget")
    expect(d.send).toHaveBeenCalledTimes(1)
  })

  it("treats a reused idempotency key as already sent", async () => {
    const send = vi
      .fn()
      .mockRejectedValueOnce(new EmailSendError("used", "invalid_idempotent_request", 409))
    const { d } = harness({ send })
    expect(await createScheduledSender(d).deliver(job(1, { alsoRecord: ["x"] }))).toBe("sent")
    const memory = d.claims as ReturnType<typeof memoryClaimStore>
    expect([...memory.rows.values()].every((r) => r.sentAt !== null)).toBe(true)
    expect(memory.rows.size).toBe(2)
  })

  it("reclaims an unsent claim only after an hour on the store's clock, keeping its idempotency key", async () => {
    const time = { t: T0 }
    const claims = memoryClaimStore(() => time.t)
    const first = await claims.claim("alert", "k", "u")
    time.t += STALE_CLAIM_MS - 1000
    expect(await claims.claim("alert", "k", "u")).toBeNull()
    time.t += 2000
    expect(await claims.claim("alert", "k", "u")).toBe(first)
  })

  it("lets a sent alert claim lapse after 30 days, but not a renewal claim", async () => {
    const time = { t: T0 }
    const claims = memoryClaimStore(() => time.t)
    await claims.claim("alert", "a", "u")
    await claims.markSent("a", "u")
    await claims.record("renewal", ["r"], "u")
    time.t += ALERT_CLAIM_LAPSE_MS - DAY
    expect(await claims.liveClaims(["a", "r"], ["u"])).toEqual(new Set(["a\u0000u", "r\u0000u"]))
    time.t += 2 * DAY
    expect(await claims.liveClaims(["a", "r"], ["u"])).toEqual(new Set(["r\u0000u"]))
    expect(await claims.claim("alert", "a", "u")).not.toBeNull()
    expect(await claims.claim("renewal", "r", "u")).toBeNull()
  })
})
