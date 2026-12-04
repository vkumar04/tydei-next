import { prisma } from "@/lib/db"
import { AI_CREDIT_COSTS, type AIAction } from "@/lib/ai/config"
import { loadCurrentCreditRow } from "@/lib/ai/credit-period"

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

    const credit = await loadCurrentCreditRow(where)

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
