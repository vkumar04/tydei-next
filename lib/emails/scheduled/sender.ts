import { createHash } from "node:crypto"
import type {
  ScheduledEmailDeps,
  ScheduledEmailJob,
  ScheduledEmailKind,
} from "@/lib/emails/scheduled/types"

export const RESEND_IDEMPOTENCY_KEY_MAX = 256

const RATE_LIMIT_CODES = new Set([
  "rate_limit_exceeded",
  "daily_quota_exceeded",
  "monthly_quota_exceeded",
])

export type DeliveryOutcome = "sent" | "skipped" | "failed" | "rate_limited"

export function idempotencyKeyFor(
  kind: ScheduledEmailKind,
  key: string,
  recipient: string,
): string {
  const raw = `${kind}:${key}:${recipient}`
  if (raw.length <= RESEND_IDEMPOTENCY_KEY_MAX) return raw
  return `${kind}:${createHash("sha256").update(raw).digest("hex")}`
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
}

export function createScheduledSender(
  deps: ScheduledEmailDeps,
  now: Date,
): ScheduledSender {
  let stopped = false
  let lastSendAt = Number.NEGATIVE_INFINITY

  async function finish(job: ScheduledEmailJob): Promise<void> {
    await deps.claims.markSent(job.key, job.recipientId, now)
    if (job.alsoRecord && job.alsoRecord.length > 0) {
      await deps.claims.record(job.kind, job.alsoRecord, job.recipientId, now)
    }
  }

  return {
    get stopped() {
      return stopped
    },
    async deliver(job) {
      if (stopped) return "rate_limited"
      const claimed = await deps.claims.claim(job.kind, job.key, job.recipientId, now)
      if (!claimed) return "skipped"
      try {
        const email = await job.render()
        const wait = lastSendAt + deps.minIntervalMs - deps.clock()
        if (wait > 0) await deps.sleep(wait)
        lastSendAt = deps.clock()
        await deps.send({
          to: job.to,
          subject: email.subject,
          html: email.html,
          text: email.text,
          idempotencyKey: idempotencyKeyFor(job.kind, job.key, job.recipientId),
          tags: [{ name: "kind", value: job.kind }],
        })
      } catch (err) {
        if (isAlreadySentError(err)) {
          await finish(job)
          return "sent"
        }
        await deps.claims.release(job.key, job.recipientId)
        if (isRateLimitError(err)) {
          stopped = true
          console.error(`[scheduled-emails:${job.kind}]`, "rate limited; stopping this run", {
            key: job.key,
            recipientId: job.recipientId,
          })
          return "rate_limited"
        }
        logFailure(job, err)
        return "failed"
      }
      await finish(job)
      return "sent"
    },
  }
}
