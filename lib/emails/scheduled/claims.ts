import "server-only"
import { prisma } from "@/lib/db"
import {
  claimId,
  claimIsLive,
  EMAIL_SEND_RETENTION_MS,
  SENT_CLAIM_LAPSE_MS,
  type ClaimStore,
} from "@/lib/emails/scheduled/types"

export const prismaClaimStore: ClaimStore = {
  async liveClaims(keys, recipients) {
    if (keys.length === 0 || recipients.length === 0) return new Set()
    const rows = await prisma.emailSend.findMany({
      where: { key: { in: [...new Set(keys)] }, recipient: { in: [...new Set(recipients)] } },
      select: { key: true, recipient: true, kind: true, sentAt: true, createdAt: true },
    })
    const nowMs = Date.now()
    return new Set(
      rows.filter((r) => claimIsLive(r, nowMs)).map((r) => claimId(r.key, r.recipient)),
    )
  },

  async claim(kind, key, recipient) {
    const [created] = await prisma.emailSend.createManyAndReturn({
      data: [{ kind, key, recipient, createdAt: new Date() }],
      skipDuplicates: true,
      select: { id: true },
    })
    if (created) return created.id
    const existing = await prisma.emailSend.findUnique({
      where: { key_recipient: { key, recipient } },
      select: { id: true, kind: true, sentAt: true, createdAt: true },
    })
    if (!existing || claimIsLive(existing, Date.now())) return null
    const reclaimed = await prisma.emailSend.updateMany({
      where: { id: existing.id, sentAt: existing.sentAt, createdAt: existing.createdAt },
      data: { kind, sentAt: null, skipped: false, createdAt: new Date() },
    })
    return reclaimed.count === 1 ? existing.id : null
  },

  async markSent(key, recipient) {
    await prisma.emailSend.updateMany({
      where: { key, recipient },
      data: { sentAt: new Date(), skipped: false },
    })
  },

  async release(key, recipient) {
    await prisma.emailSend.deleteMany({ where: { key, recipient, sentAt: null } })
  },

  async record(kind, keys, recipient) {
    if (keys.length === 0) return
    const now = new Date()
    await prisma.emailSend.createMany({
      data: keys.map((key) => ({ kind, key, recipient, sentAt: now, createdAt: now })),
      skipDuplicates: true,
    })
    await prisma.emailSend.updateMany({
      where: { key: { in: keys }, recipient, sentAt: null },
      data: { sentAt: now },
    })
  },

  async recordSkipped(kind, keys, recipient) {
    if (keys.length === 0) return
    const now = new Date()
    await prisma.emailSend.createMany({
      data: keys.map((key) => ({ kind, key, recipient, sentAt: now, skipped: true, createdAt: now })),
      skipDuplicates: true,
    })
    const lapse = SENT_CLAIM_LAPSE_MS[kind]
    if (lapse === undefined) return
    await prisma.emailSend.updateMany({
      where: {
        key: { in: keys },
        recipient,
        kind,
        sentAt: { lt: new Date(now.getTime() - lapse) },
      },
      data: { sentAt: now, skipped: true },
    })
  },

  async prune() {
    const now = new Date()
    const cutoff = new Date(now.getTime() - EMAIL_SEND_RETENTION_MS)
    const dropped = await prisma.emailSend.deleteMany({
      where: {
        OR: [
          { kind: { in: ["alert", "digest"] }, sentAt: { lt: cutoff } },
          { sentAt: null, createdAt: { lt: cutoff } },
        ],
      },
    })
    const renewals = await prisma.$executeRaw`
      DELETE FROM "email_send"
      WHERE "kind" = 'renewal'
        AND "sentAt" < ${cutoff}
        AND substring("key" from '^renewal:[^:]+:(.+):[0-9]+$')::timestamptz < ${now}
    `
    return dropped.count + renewals
  },
}
