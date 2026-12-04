import { afterEach, describe, expect, it, vi } from "vitest"

const prismaAccess = vi.hoisted(() => vi.fn())

vi.mock("@/lib/db", () => ({
  prisma: new Proxy(
    {},
    {
      get(_target, prop) {
        prismaAccess(prop)
        throw new Error(`prisma.${String(prop)} touched while scheduled emails are off`)
      },
    },
  ),
}))

import { runScheduledEmails, scheduledEmailsEnabled } from "@/lib/emails/scheduled/run"

const ORIGINAL = process.env.SCHEDULED_EMAILS

afterEach(() => {
  if (ORIGINAL === undefined) delete process.env.SCHEDULED_EMAILS
  else process.env.SCHEDULED_EMAILS = ORIGINAL
})

describe("SCHEDULED_EMAILS kill switch", () => {
  it("is on only for the exact value \"on\"", () => {
    expect(scheduledEmailsEnabled({ SCHEDULED_EMAILS: "on" })).toBe(true)
    for (const value of [undefined, "", "ON", "true", "1", "off"]) {
      expect(scheduledEmailsEnabled({ SCHEDULED_EMAILS: value })).toBe(false)
    }
  })

  it("computes nothing, sends nothing and writes no claim when unset", async () => {
    delete process.env.SCHEDULED_EMAILS
    const send = vi.fn()
    const claims = {
      liveClaims: vi.fn(),
      claim: vi.fn(),
      markSent: vi.fn(),
      release: vi.fn(),
      record: vi.fn(),
      recordSkipped: vi.fn(),
      prune: vi.fn(),
    }
    const now = new Date("2026-12-07T14:00:00Z")
    const counts = await runScheduledEmails({ now }, { send, claims })
    expect(counts).toEqual({
      enabled: false,
      alerts: 0,
      renewals: 0,
      digests: 0,
      failures: 0,
      rateLimited: false,
      budgetExhausted: false,
      pruned: 0,
    })
    expect(send).not.toHaveBeenCalled()
    expect(claims.claim).not.toHaveBeenCalled()
    expect(claims.record).not.toHaveBeenCalled()
    expect(claims.recordSkipped).not.toHaveBeenCalled()
    expect(claims.prune).not.toHaveBeenCalled()
    expect(prismaAccess).not.toHaveBeenCalled()
  })
})
