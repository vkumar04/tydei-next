import { prismaClaimStore } from "@/lib/emails/scheduled/claims"
import { planFacilityAlertEmails, planVendorAlertEmails } from "@/lib/emails/scheduled/alerts"
import { planFacilityRenewalEmails, planVendorRenewalEmails } from "@/lib/emails/scheduled/renewals"
import { planDigestEmails } from "@/lib/emails/scheduled/digest"
import { createScheduledSender } from "@/lib/emails/scheduled/sender"
import type { ScheduledEmailDeps, ScheduledEmailJob } from "@/lib/emails/scheduled/types"

export const RESEND_MIN_INTERVAL_MS = 250

export function scheduledEmailsEnabled(
  env: Record<string, string | undefined> = process.env,
): boolean {
  return env.SCHEDULED_EMAILS === "on"
}

export interface ScheduledEmailCounts {
  enabled: boolean
  alerts: number
  renewals: number
  digests: number
  failures: number
  rateLimited: boolean
}

type Part = "alerts" | "renewals" | "digests"

const defaultDeps: ScheduledEmailDeps = {
  send: async (input) => (await import("@/lib/email")).sendEmail(input),
  claims: prismaClaimStore,
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  clock: () => Date.now(),
  minIntervalMs: RESEND_MIN_INTERVAL_MS,
}

export async function runScheduledEmails(
  { now, runStart }: { now: Date; runStart: Date },
  overrides: Partial<ScheduledEmailDeps> = {},
): Promise<ScheduledEmailCounts> {
  const counts: ScheduledEmailCounts = {
    enabled: scheduledEmailsEnabled(),
    alerts: 0,
    renewals: 0,
    digests: 0,
    failures: 0,
    rateLimited: false,
  }
  if (!counts.enabled) return counts

  const deps: ScheduledEmailDeps = { ...defaultDeps, ...overrides }
  const sender = createScheduledSender(deps, now)

  const parts: Array<[Part, Array<() => Promise<ScheduledEmailJob[]>>]> = [
    [
      "alerts",
      [
        () => planFacilityAlertEmails(runStart, now, deps.claims),
        () => planVendorAlertEmails(runStart, now, deps.claims),
      ],
    ],
    [
      "renewals",
      [
        () => planFacilityRenewalEmails(now, deps.claims),
        () => planVendorRenewalEmails(now, deps.claims),
      ],
    ],
    ["digests", [() => planDigestEmails(now, deps.claims)]],
  ]

  for (const [part, planners] of parts) {
    for (const plan of planners) {
      if (sender.stopped) break
      try {
        const jobs = await plan()
        for (const job of jobs) {
          const outcome = await sender.deliver(job)
          if (outcome === "sent") counts[part] += 1
          else if (outcome === "failed") counts.failures += 1
          else if (outcome === "rate_limited") break
        }
      } catch (err) {
        counts.failures += 1
        console.error(`[scheduled-emails:${part}]`, err)
      }
    }
  }
  counts.rateLimited = sender.stopped
  return counts
}
