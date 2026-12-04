import { prisma } from "@/lib/db"
import type { AICredit, Prisma } from "@/lib/generated/prisma/client"
import { creditGrant } from "@/lib/ai/credit-tiers"

export type CreditOwner = { facilityId: string } | { vendorId: string }

type CreditClient = typeof prisma | Prisma.TransactionClient

const DAY_MS = 86_400_000

export function creditPeriodFor(now: Date): { start: Date; end: Date } {
  return {
    start: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)),
    end: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0, 23, 59, 59, 999)),
  }
}

export function creditPeriodEnded(row: Pick<AICredit, "billingPeriodEnd">, now: Date): boolean {
  const today = Math.floor(now.getTime() / DAY_MS) * DAY_MS
  const end = Math.floor(row.billingPeriodEnd.getTime() / DAY_MS) * DAY_MS
  return end < today
}

function creditOwnerKey(owner: CreditOwner): string {
  return "facilityId" in owner ? `ai-credit:facility:${owner.facilityId}` : `ai-credit:vendor:${owner.vendorId}`
}

function newestCreditRow(client: CreditClient, owner: CreditOwner): Promise<AICredit | null> {
  return client.aICredit.findFirst({ where: owner, orderBy: { billingPeriodEnd: "desc" } })
}

export interface CurrentCreditRow {
  row: AICredit
  previous: AICredit | null
  created: boolean
}

export async function ensureCurrentCreditRow(
  tx: Prisma.TransactionClient,
  owner: CreditOwner,
  now: Date = new Date(),
): Promise<CurrentCreditRow> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${creditOwnerKey(owner)}, 0))`
  const newest = await newestCreditRow(tx, owner)
  if (newest && !creditPeriodEnded(newest, now)) {
    return { row: newest, previous: newest, created: false }
  }
  const { start, end } = creditPeriodFor(now)
  const row = await tx.aICredit.create({
    data: {
      ...owner,
      ...creditGrant(newest?.tierId),
      usedCredits: 0,
      rolloverCredits: 0,
      billingPeriodStart: start,
      billingPeriodEnd: end,
    },
  })
  return { row, previous: newest, created: true }
}

export async function loadCurrentCreditRow(
  owner: CreditOwner,
  now: Date = new Date(),
): Promise<AICredit> {
  const newest = await newestCreditRow(prisma, owner)
  if (newest && !creditPeriodEnded(newest, now)) return newest
  const { row } = await prisma.$transaction((tx) => ensureCurrentCreditRow(tx, owner, now))
  return row
}
