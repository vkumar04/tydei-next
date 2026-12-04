import { prisma } from "@/lib/db"
import { claimId, STALE_CLAIM_MS, type ClaimStore } from "@/lib/emails/scheduled/types"

function staleBefore(now: Date): Date {
  return new Date(now.getTime() - STALE_CLAIM_MS)
}

export const prismaClaimStore: ClaimStore = {
  async liveClaims(keys, recipients, now) {
    if (keys.length === 0 || recipients.length === 0) return new Set()
    const rows = await prisma.emailSend.findMany({
      where: {
        key: { in: [...new Set(keys)] },
        recipient: { in: [...new Set(recipients)] },
        OR: [{ sentAt: { not: null } }, { createdAt: { gte: staleBefore(now) } }],
      },
      select: { key: true, recipient: true },
    })
    return new Set(rows.map((r) => claimId(r.key, r.recipient)))
  },

  async claim(kind, key, recipient, now) {
    const created = await prisma.emailSend.createMany({
      data: [{ kind, key, recipient, createdAt: now }],
      skipDuplicates: true,
    })
    if (created.count === 1) return true
    const reclaimed = await prisma.emailSend.updateMany({
      where: { key, recipient, sentAt: null, createdAt: { lt: staleBefore(now) } },
      data: { kind, createdAt: now },
    })
    return reclaimed.count === 1
  },

  async markSent(key, recipient, now) {
    await prisma.emailSend.updateMany({
      where: { key, recipient },
      data: { sentAt: now },
    })
  },

  async release(key, recipient) {
    await prisma.emailSend.deleteMany({ where: { key, recipient, sentAt: null } })
  },

  async record(kind, keys, recipient, now) {
    if (keys.length === 0) return
    await prisma.emailSend.createMany({
      data: keys.map((key) => ({ kind, key, recipient, sentAt: now, createdAt: now })),
      skipDuplicates: true,
    })
    await prisma.emailSend.updateMany({
      where: { key: { in: keys }, recipient, sentAt: null },
      data: { sentAt: now },
    })
  },
}
