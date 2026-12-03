import { describe, it, expect, vi, beforeEach } from "vitest"

vi.mock("@/lib/db", () => ({
  prisma: {
    aICredit: {
      findFirst: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
    },
    aIUsageRecord: {
      create: vi.fn(),
    },
    $transaction: vi.fn(),
    $executeRaw: vi.fn(async () => 0),
  },
}))

import { prisma } from "@/lib/db"
import { recordClaudeUsage } from "@/lib/ai/record-usage"

const pr = prisma as unknown as {
  aICredit: {
    findFirst: ReturnType<typeof vi.fn>
    create: ReturnType<typeof vi.fn>
    update: ReturnType<typeof vi.fn>
  }
  aIUsageRecord: { create: ReturnType<typeof vi.fn> }
  $transaction: ReturnType<typeof vi.fn>
}

const CURRENT_PERIOD = {
  billingPeriodStart: new Date("2026-12-01T00:00:00Z"),
  billingPeriodEnd: new Date("2999-12-31T00:00:00Z"),
}

function usageTransaction(updated: Record<string, unknown>) {
  pr.$transaction.mockImplementation(async (arg: unknown) =>
    typeof arg === "function" ? (arg as (tx: unknown) => unknown)(prisma) : [{ id: "usage-1" }, updated],
  )
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe("recordClaudeUsage", () => {
  it("records usage and debits existing AICredit row", async () => {
    pr.aICredit.findFirst.mockResolvedValue({
      id: "credit-1",
      facilityId: "f1",
      vendorId: null,
      tierId: "enterprise",
      monthlyCredits: 5000,
      usedCredits: 0,
      rolloverCredits: 0,
      ...CURRENT_PERIOD,
    })
    usageTransaction({ id: "credit-1", monthlyCredits: 5000, rolloverCredits: 0, usedCredits: 3 })

    const result = await recordClaudeUsage({
      facilityId: "f1",
      userId: "u1",
      userName: "Test User",
      action: "ai_chat_question",
      description: "test chat",
    })

    expect(pr.aICredit.findFirst).toHaveBeenCalledWith({
      where: { facilityId: "f1" },
      orderBy: { billingPeriodEnd: "desc" },
    })
    expect(pr.aICredit.create).not.toHaveBeenCalled()
    expect(pr.$transaction).toHaveBeenCalledTimes(1)
    expect(result).toEqual({
      recorded: true,
      creditsUsed: 3,
      remaining: 4997,
    })
  })

  it("lazily provisions a default AICredit row at the enterprise tier limit, never above it", async () => {
    pr.aICredit.findFirst.mockResolvedValue(null)
    pr.aICredit.create.mockResolvedValue({
      id: "credit-new",
      facilityId: "f1",
      vendorId: null,
      tierId: "enterprise",
      monthlyCredits: 5000,
      usedCredits: 0,
      rolloverCredits: 0,
      ...CURRENT_PERIOD,
    })
    usageTransaction({ id: "credit-new", monthlyCredits: 5000, rolloverCredits: 0, usedCredits: 10 })

    const result = await recordClaudeUsage({
      facilityId: "f1",
      userId: "u1",
      userName: "Test",
      action: "ai_recommendation",
      description: "rebate insight",
    })

    expect(pr.aICredit.create).toHaveBeenCalledTimes(1)
    const createArgs = pr.aICredit.create.mock.calls[0][0]
    expect(createArgs.data.facilityId).toBe("f1")
    expect(createArgs.data.tierId).toBe("enterprise")
    expect(createArgs.data.monthlyCredits).toBe(5000)
    expect(result.recorded).toBe(true)
    expect(result.creditsUsed).toBe(10)
  })

  it("debits a fresh current-period row once the stored period has ended", async () => {
    const june = {
      id: "credit-june",
      facilityId: "f1",
      vendorId: null,
      tierId: "starter",
      monthlyCredits: 500,
      usedCredits: 500,
      rolloverCredits: 0,
      billingPeriodStart: new Date("2020-06-01T00:00:00Z"),
      billingPeriodEnd: new Date("2020-06-30T00:00:00Z"),
    }
    pr.aICredit.findFirst.mockResolvedValue(june)
    pr.aICredit.create.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({
      id: "credit-now",
      ...data,
    }))
    usageTransaction({ id: "credit-now", monthlyCredits: 500, rolloverCredits: 0, usedCredits: 3 })

    const result = await recordClaudeUsage({
      facilityId: "f1",
      userId: "u1",
      userName: "Test",
      action: "ai_chat_question",
      description: "x",
    })

    expect(pr.aICredit.create.mock.calls[0][0].data).toMatchObject({
      facilityId: "f1",
      tierId: "starter",
      monthlyCredits: 500,
      usedCredits: 0,
    })
    expect(pr.aICredit.update).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: "credit-now" } }),
    )
    expect(result).toEqual({ recorded: true, creditsUsed: 3, remaining: 497 })
  })

  it("returns recorded:false when prisma throws (never throws)", async () => {
    pr.aICredit.findFirst.mockRejectedValue(new Error("db down"))
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {})

    const result = await recordClaudeUsage({
      facilityId: "f1",
      userId: "u1",
      userName: "Test",
      action: "ai_chat_question",
      description: "x",
    })

    expect(result).toEqual({
      recorded: false,
      creditsUsed: 3,
      remaining: null,
    })
    expect(errorSpy).toHaveBeenCalledWith(
      "[recordClaudeUsage]",
      expect.any(Error),
      expect.objectContaining({ facilityId: "f1", action: "ai_chat_question" }),
    )
    errorSpy.mockRestore()
  })

  it("no-ops when neither facilityId nor vendorId provided", async () => {
    const result = await recordClaudeUsage({
      userId: "u1",
      userName: "Test",
      action: "ai_chat_question",
      description: "x",
    })

    expect(pr.aICredit.findFirst).not.toHaveBeenCalled()
    expect(result.recorded).toBe(false)
    expect(result.creditsUsed).toBe(3)
  })
})
