import {
  claimId,
  claimIsLive,
  EMAIL_SEND_RETENTION_MS,
  SENT_CLAIM_LAPSE_MS,
  type ClaimStore,
  type ScheduledEmailKind,
} from "@/lib/emails/scheduled/types"

export interface MemoryClaim {
  id: string
  kind: ScheduledEmailKind
  key: string
  recipient: string
  sentAt: Date | null
  skipped: boolean
  createdAt: Date
}

export function memoryClaimStore(
  clock: () => number = () => Date.now(),
): ClaimStore & { rows: Map<string, MemoryClaim> } {
  const rows = new Map<string, MemoryClaim>()
  let seq = 0
  const now = () => new Date(clock())
  return {
    rows,
    async liveClaims(keys, recipients) {
      const out = new Set<string>()
      for (const key of keys) {
        for (const recipient of recipients) {
          const row = rows.get(claimId(key, recipient))
          if (row && claimIsLive(row, clock())) out.add(claimId(key, recipient))
        }
      }
      return out
    },
    async claim(kind, key, recipient) {
      const id = claimId(key, recipient)
      const row = rows.get(id)
      if (row && claimIsLive(row, clock())) return null
      if (row) {
        Object.assign(row, { kind, sentAt: null, skipped: false, createdAt: now() })
        return row.id
      }
      seq += 1
      const created = { id: `claim-${seq}`, kind, key, recipient, sentAt: null, skipped: false, createdAt: now() }
      rows.set(id, created)
      return created.id
    },
    async markSent(key, recipient) {
      const row = rows.get(claimId(key, recipient))
      if (row) {
        row.sentAt = now()
        row.skipped = false
      }
    },
    async release(key, recipient) {
      const id = claimId(key, recipient)
      if (rows.get(id)?.sentAt === null) rows.delete(id)
    },
    async record(kind, keys, recipient) {
      for (const key of keys) {
        const id = claimId(key, recipient)
        const row = rows.get(id)
        if (row) row.sentAt ??= now()
        else {
          seq += 1
          rows.set(id, { id: `claim-${seq}`, kind, key, recipient, sentAt: now(), skipped: false, createdAt: now() })
        }
      }
    },
    async recordSkipped(kind, keys, recipient) {
      const lapse = SENT_CLAIM_LAPSE_MS[kind]
      for (const key of keys) {
        const id = claimId(key, recipient)
        const row = rows.get(id)
        if (!row) {
          seq += 1
          rows.set(id, { id: `claim-${seq}`, kind, key, recipient, sentAt: now(), skipped: true, createdAt: now() })
        } else if (lapse !== undefined && row.sentAt && row.sentAt.getTime() < clock() - lapse) {
          row.sentAt = now()
          row.skipped = true
        }
      }
    },
    async prune() {
      let n = 0
      for (const [id, row] of rows) {
        if (row.sentAt && row.sentAt.getTime() < clock() - EMAIL_SEND_RETENTION_MS) {
          rows.delete(id)
          n += 1
        }
      }
      return n
    },
  }
}
