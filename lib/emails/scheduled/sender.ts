import "server-only"
import type { ScheduledEmailDeps, ScheduledEmailJob, ScheduledEmailKind } from "@/lib/emails/scheduled/types"

const RATE_LIMIT_CODES = new Set([
  "rate_limit_exceeded",
  "daily_quota_exceeded",
  "monthly_quota_exceeded",
])

export type DeliveryOutcome = "sent" | "skipped" | "failed" | "stopped"

export type StopReason = "rate_limited" | "budget"

export function idempotencyKeyFor(kind: ScheduledEmailKind, claimToken: string): string {
  return `${kind}:${claimToken}`
}

interface ProviderError {
  code: string | null
  statusCode: number | null
}

function providerError(err: unknown): ProviderError | null {
  if (!err || typeof err !== "object") return null
  const e = err as { code?: unknown; statusCode?: unknown; name?: unknown }
  if (e.name !== "EmailSendError") return null
  return {
    code: typeof e.code === "string" ? e.code : null,
    statusCode: typeof e.statusCode === "number" ? e.statusCode : null,
  }
}

export function isRateLimitError(err: unknown): boolean {
  const p = providerError(err)
  if (!p) return false
  return p.statusCode === 429 || (p.code !== null && RATE_LIMIT_CODES.has(p.code))
}

export function mayHaveBeenAccepted(err: unknown): boolean {
  const p = providerError(err)
  if (!p) return true
  return p.statusCode === null || p.statusCode >= 500
}

export function isAlreadySentError(err: unknown): boolean {
  return providerError(err)?.code === "invalid_idempotent_request"
}

function logFailure(job: ScheduledEmailJob, err: unknown): void {
  const p = providerError(err)
  const detail = p
    ? { code: p.code, statusCode: p.statusCode }
    : { error: err instanceof Error ? err.name : "unknown" }
  console.error(`[scheduled-emails:${job.kind}]`, "send failed", {
    ...detail,
    key: job.key,
    recipientId: job.recipientId,
  })
}

export interface ScheduledSender {
  deliver(job: ScheduledEmailJob): Promise<DeliveryOutcome>
  readonly stopped: boolean
  readonly stopReason: StopReason | null
}

export function createScheduledSender(
  deps: ScheduledEmailDeps,
  startedAt: number = deps.clock(),
): ScheduledSender {
  let stopReason: StopReason | null = null
  let attempts = 0
  let lastSendAt = Number.NEGATIVE_INFINITY

  function budgetSpent(): boolean {
    return attempts >= deps.maxSends || deps.clock() - startedAt >= deps.budgetMs
  }

  async function finish(job: ScheduledEmailJob): Promise<void> {
    await deps.claims.markSent(job.key, job.recipientId)
    if (job.alsoRecord && job.alsoRecord.length > 0) {
      await deps.claims.record(job.kind, job.alsoRecord, job.recipientId)
    }
  }

  return {
    get stopped() {
      return stopReason !== null
    },
    get stopReason() {
      return stopReason
    },
    async deliver(job) {
      if (stopReason === null && budgetSpent()) {
        stopReason = "budget"
        console.info(`[scheduled-emails:${job.kind}]`, "send budget spent; the rest waits for the next run", {
          attempts,
          elapsedMs: deps.clock() - startedAt,
        })
      }
      if (stopReason !== null) return "stopped"
      const token = await deps.claims.claim(job.kind, job.key, job.recipientId)
      if (token === null) return "skipped"
      attempts += 1
      let sending = false
      try {
        const email = await job.render()
        const wait = lastSendAt + deps.minIntervalMs - deps.clock()
        if (wait > 0) await deps.sleep(wait)
        lastSendAt = deps.clock()
        sending = true
        await deps.send({
          to: job.to,
          subject: email.subject,
          html: email.html,
          text: email.text,
          idempotencyKey: idempotencyKeyFor(job.kind, token),
          tags: [{ name: "kind", value: job.kind }],
        })
      } catch (err) {
        if (isAlreadySentError(err)) {
          await finish(job)
          return "sent"
        }
        if (sending && !isRateLimitError(err) && mayHaveBeenAccepted(err)) {
          logFailure(job, err)
          return "failed"
        }
        await deps.claims.release(job.key, job.recipientId)
        if (isRateLimitError(err)) {
          stopReason = "rate_limited"
          console.error(`[scheduled-emails:${job.kind}]`, "rate limited; stopping this run", {
            key: job.key,
            recipientId: job.recipientId,
          })
          return "stopped"
        }
        logFailure(job, err)
        return "failed"
      }
      await finish(job)
      return "sent"
    },
  }
}
