import "server-only"
import type { RenderedEmail } from "@/lib/emails/render"
import type { SendEmailInput } from "@/lib/email"

const DAY_MS = 24 * 60 * 60 * 1000

export const STALE_CLAIM_MS = 60 * 60 * 1000
export const ALERT_CLAIM_LAPSE_MS = 30 * DAY_MS
export const EMAIL_SEND_RETENTION_MS = 120 * DAY_MS

export type ScheduledEmailKind = "alert" | "renewal" | "digest"

export const SENT_CLAIM_LAPSE_MS: Partial<Record<ScheduledEmailKind, number>> = {
  alert: ALERT_CLAIM_LAPSE_MS,
}

export interface ScheduledEmailJob {
  kind: ScheduledEmailKind
  key: string
  recipientId: string
  to: string
  render: () => Promise<RenderedEmail>
  alsoRecord?: string[]
}

export interface ClaimStore {
  liveClaims(keys: string[], recipients: string[]): Promise<Set<string>>
  claim(kind: ScheduledEmailKind, key: string, recipient: string): Promise<string | null>
  markSent(key: string, recipient: string): Promise<void>
  release(key: string, recipient: string): Promise<void>
  record(kind: ScheduledEmailKind, keys: string[], recipient: string): Promise<void>
  recordSkipped(kind: ScheduledEmailKind, keys: string[], recipient: string): Promise<void>
  prune(): Promise<number>
}

export type SendScheduledEmail = (input: SendEmailInput) => Promise<unknown>

export interface ScheduledEmailDeps {
  send: SendScheduledEmail
  claims: ClaimStore
  sleep: (ms: number) => Promise<void>
  clock: () => number
  minIntervalMs: number
  budgetMs: number
  maxSends: number
}

export function claimId(key: string, recipient: string): string {
  return `${key}\u0000${recipient}`
}

export function claimIsLive(
  row: { kind: string; sentAt: Date | null; createdAt: Date },
  nowMs: number,
): boolean {
  if (row.sentAt === null) return row.createdAt.getTime() >= nowMs - STALE_CLAIM_MS
  const lapse = SENT_CLAIM_LAPSE_MS[row.kind as ScheduledEmailKind]
  return lapse === undefined || row.sentAt.getTime() >= nowMs - lapse
}
