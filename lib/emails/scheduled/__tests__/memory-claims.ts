import {
  claimId,
  STALE_CLAIM_MS,
  type ClaimStore,
  type ScheduledEmailKind,
} from "@/lib/emails/scheduled/types"

export interface MemoryClaim {
  kind: ScheduledEmailKind
  key: string
  recipient: string
  sentAt: Date | null
  createdAt: Date
}

export function memoryClaimStore(): ClaimStore & { rows: Map<string, MemoryClaim> } {
  const rows = new Map<string, MemoryClaim>()
  const live = (row: MemoryClaim, now: Date) =>
    row.sentAt !== null || row.createdAt.getTime() >= now.getTime() - STALE_CLAIM_MS
  return {
    rows,
    async liveClaims(keys, recipients, now) {
      const out = new Set<string>()
      for (const key of keys) {
        for (const recipient of recipients) {
          const row = rows.get(claimId(key, recipient))
          if (row && live(row, now)) out.add(claimId(key, recipient))
        }
      }
      return out
    },
    async claim(kind, key, recipient, now) {
      const id = claimId(key, recipient)
      const row = rows.get(id)
      if (row && live(row, now)) return false
      rows.set(id, { kind, key, recipient, sentAt: null, createdAt: now })
      return true
    },
    async markSent(key, recipient, now) {
      const row = rows.get(claimId(key, recipient))
      if (row) row.sentAt = now
    },
    async release(key, recipient) {
      const id = claimId(key, recipient)
      if (rows.get(id)?.sentAt === null) rows.delete(id)
    },
    async record(kind, keys, recipient, now) {
      for (const key of keys) {
        const id = claimId(key, recipient)
        const row = rows.get(id)
        if (row) row.sentAt ??= now
        else rows.set(id, { kind, key, recipient, sentAt: now, createdAt: now })
      }
    },
  }
}
