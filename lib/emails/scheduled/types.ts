import type { RenderedEmail } from "@/lib/emails/render"
import type { SendEmailInput } from "@/lib/email"

export const STALE_CLAIM_MS = 60 * 60 * 1000

export type ScheduledEmailKind = "alert" | "renewal" | "digest"

export interface ScheduledEmailJob {
  kind: ScheduledEmailKind
  key: string
  recipientId: string
  to: string
  render: () => Promise<RenderedEmail>
  alsoRecord?: string[]
}

export interface ClaimStore {
  liveClaims(keys: string[], recipients: string[], now: Date): Promise<Set<string>>
  claim(kind: ScheduledEmailKind, key: string, recipient: string, now: Date): Promise<boolean>
  markSent(key: string, recipient: string, now: Date): Promise<void>
  release(key: string, recipient: string): Promise<void>
  record(kind: ScheduledEmailKind, keys: string[], recipient: string, now: Date): Promise<void>
}

export type SendScheduledEmail = (input: SendEmailInput) => Promise<unknown>

export interface ScheduledEmailDeps {
  send: SendScheduledEmail
  claims: ClaimStore
  sleep: (ms: number) => Promise<void>
  clock: () => number
  minIntervalMs: number
}

export function claimId(key: string, recipient: string): string {
  return `${key}\u0000${recipient}`
}
