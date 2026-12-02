import { prisma } from "@/lib/db"
import { AI_CREDIT_COSTS, type AIAction } from "@/lib/ai/config"

export interface RecordUsageInput {
  facilityId?: string | null
  vendorId?: string | null
  userId: string
  userName: string
  action: AIAction
  description: string
  quantity?: number
}

export interface RecordUsageResult {
  recorded: boolean
  creditsUsed: number
  remaining: number | null
}

const DEFAULT_MONTHLY_CREDITS = 1_000_000

function startOfMonth(d: Date): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1))
}

function endOfMonth(d: Date): Date {
  return new Date(
    Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0, 23, 59, 59, 999),
  )
}

export async function recordClaudeUsage(
  input: RecordUsageInput,
): Promise<RecordUsageResult> {
  const quantity = input.quantity ?? 1
  const creditsUsed = AI_CREDIT_COSTS[input.action] * quantity

  try {
    if (!input.facilityId && !input.vendorId) {
      return { recorded: false, creditsUsed, remaining: null }
    }

    const where = input.facilityId
      ? { facilityId: input.facilityId }
      : { vendorId: input.vendorId as string }

    let credit = await prisma.aICredit.findFirst({
      where,
      orderBy: { billingPeriodEnd: "desc" },
    })

    if (!credit) {
      const now = new Date()
      credit = await prisma.aICredit.create({
        data: {
          facilityId: input.facilityId ?? null,
          vendorId: input.vendorId ?? null,
          tierId: "enterprise",
          monthlyCredits: DEFAULT_MONTHLY_CREDITS,
          usedCredits: 0,
          rolloverCredits: 0,
          billingPeriodStart: startOfMonth(now),
          billingPeriodEnd: endOfMonth(now),
        },
      })
    }

    const creditId = credit.id

    const [, updated] = await prisma.$transaction([
      prisma.aIUsageRecord.create({
        data: {
          creditId,
          action: input.action,
          creditsUsed,
          userId: input.userId,
          userName: input.userName,
          description: input.description.slice(0, 300),
        },
      }),
      prisma.aICredit.update({
        where: { id: creditId },
        data: { usedCredits: { increment: creditsUsed } },
      }),
    ])

    const remaining = Math.max(
      0,
      updated.monthlyCredits + updated.rolloverCredits - updated.usedCredits,
    )

    return { recorded: true, creditsUsed, remaining }
  } catch (err) {
    console.error("[recordClaudeUsage]", err, {
      facilityId: input.facilityId,
      vendorId: input.vendorId,
      userId: input.userId,
      action: input.action,
    })
    return { recorded: false, creditsUsed, remaining: null }
  }
}
