import { describe, it, expect, vi, beforeEach } from "vitest"

vi.mock("@/lib/actions/auth", () => ({
  requireFacility: vi.fn(async () => ({
    user: { id: "user-1" },
    facility: { id: "fac-1", name: "Test Facility" },
  })),
}))

type CacheRow = {
  id: string
  contractId: string
  inputHash: string
  response: unknown
  model: string
  expiresAt: Date
  createdAt: Date
}

let cacheRows: CacheRow[] = []
let contractFindFirstImpl: (args: {
  where: unknown
  include?: unknown
}) => unknown | Promise<unknown> = () => null

function sampleContract() {
  return {
    id: "ctr-1",
    name: "Arthrex Arthroscopy",
    contractNumber: "ARX-2024",
    vendorId: "v-1",
    facilityId: "fac-1",
    vendor: { id: "v-1", name: "Arthrex" },
    effectiveDate: new Date("2024-07-01"),
    expirationDate: new Date("2026-07-01"),
    totalValue: 3_800_000,
    annualValue: 1_900_000,
    performancePeriod: "semi_annual",
    rebatePayPeriod: "semi_annual",
    autoRenewal: true,
    terms: [
      {
        id: "t-1",
        termName: "Spend rebate",
        termType: "spend_rebate",
        baselineType: "spend_based",
        rebateMethod: "cumulative",
        evaluationPeriod: "annual",
        paymentTiming: "quarterly",
        appliesTo: "specific_category",
        categories: ["Ortho-Joints"],
        effectiveStart: new Date("2024-07-01"),
        effectiveEnd: new Date("2026-07-01"),
        spendBaseline: 0,
        tiers: [
          {
            tierNumber: 1,
            tierName: "Base",
            spendMin: 0,
            spendMax: 500_000,
            rebateType: "percent_of_spend",
            rebateValue: 0.01,
          },
          {
            tierNumber: 2,
            tierName: "Growth",
            spendMin: 500_000,
            spendMax: 1_000_000,
            rebateType: "percent_of_spend",
            rebateValue: 0.02,
          },
          {
            tierNumber: 3,
            tierName: "Fixed",
            spendMin: 1_000_000,
            spendMax: null,
            rebateType: "fixed_rebate",
            rebateValue: 30_000,
          },
        ],
      },
    ],
    rebates: [
      {
        id: "r-1",
        periodId: "p-1",
        rebateEarned: 22_000,
        rebateCollected: 22_000,
        payPeriodStart: new Date("2025-01-01"),
        payPeriodEnd: new Date("2025-03-31"),
        collectionDate: new Date("2025-04-30"),
      },
    ],
    periods: [
      {
        id: "p-1",
        periodStart: new Date("2025-01-01"),
        periodEnd: new Date("2025-03-31"),
        totalSpend: 440_000,
        rebateEarned: 22_000,
        rebateCollected: 22_000,
        tierAchieved: 2,
      },
    ],
    changeProposals: [],
  }
}

vi.mock("@/lib/contracts/accrual-timeline/build-timeline", () => ({
  buildAccrualTimelineForContract: vi.fn(async () => ({
    tierPeriods: [
      {
        termId: "t-1",
        periodStart: "2024-07-01T00:00:00.000Z",
        periodEnd: "2025-06-30T00:00:00.000Z",
        tierSpend: 398_839,
        tierAchieved: 0,
        open: false,
      },
      {
        termId: "t-1",
        periodStart: "2025-07-01T00:00:00.000Z",
        periodEnd: "2026-06-30T00:00:00.000Z",
        tierSpend: 510_691,
        tierAchieved: 0,
        open: true,
      },
    ],
  })),
}))

vi.mock("@/lib/contracts/contract-accrual-spend", () => ({
  loadContractsAccrualSpend: vi.fn(async () => new Map([["ctr-1", 267_023.09]])),
}))

vi.mock("@/lib/db", () => ({
  prisma: {
    contract: {
      findFirst: vi.fn((args: { where: unknown; include?: unknown }) =>
        Promise.resolve(contractFindFirstImpl(args)),
      ),
    },
    renewalBriefCache: {
      findFirst: vi.fn(
        async ({
          where,
        }: {
          where: { contractId: string; inputHash: string; expiresAt: { gt: Date } }
          orderBy?: unknown
        }) => {
          const row = cacheRows.find(
            (r) =>
              r.contractId === where.contractId &&
              r.inputHash === where.inputHash &&
              r.expiresAt > where.expiresAt.gt,
          )
          return row ?? null
        },
      ),
      create: vi.fn(
        async ({
          data,
        }: {
          data: Omit<CacheRow, "id" | "createdAt">
        }) => {
          const row: CacheRow = {
            ...data,
            id: `cache-${cacheRows.length + 1}`,
            createdAt: new Date(),
          }
          cacheRows.push(row)
          return row
        },
      ),
    },
  },
}))

let aiResponse: unknown = null

vi.mock("ai", () => ({
  generateText: vi.fn(async () => ({ output: aiResponse })),
  Output: {
    object: vi.fn(() => ({ __type: "zod-object" })),
  },
}))

vi.mock("@/lib/rate-limit", () => ({
  rateLimit: () => ({ success: true }),
}))

vi.mock("@/lib/ai/config", () => ({
  claudeModel: { __model: "stub" },
}))

describe("generateRenewalBrief server action", () => {
  beforeEach(() => {
    cacheRows = []
    aiResponse = null
    contractFindFirstImpl = () => sampleContract()
  })

  function validBriefPayload() {
    return {
      contractId: "ctr-1",
      generatedAt: new Date().toISOString(),
      executiveSummary:
        "The contract has captured 60% of available rebate; tier recalibration is the highest-value ask.",
      performanceSummary: {
        termMonths: 24,
        totalSpend: 3_200_000,
        projectedFullSpend: 3_800_000,
        captureRate: 0.6,
        missedTiers: [
          {
            quarter: "2025-Q2",
            tierMissed: 3,
            shortfallDollars: 58_000,
            estimatedLostRebate: 14_500,
          },
        ],
      },
      primaryAsks: [
        {
          rank: 1,
          ask: "Lower Tier 3 threshold by 10%",
          rationale:
            "Would have captured Tier 3 in 8/8 quarters if the threshold had been 10% lower.",
          quantifiedImpact: "+$62K retroactive",
        },
      ],
      concessionsOnTable: [
        {
          concession: "Extend term to 3 years",
          estimatedCost: "~$32K over 3 years",
        },
      ],
    }
  }

  it("calls Claude and persists a cache row on the first call", async () => {
    aiResponse = validBriefPayload()
    const { generateRenewalBrief } = await import(
      "@/lib/actions/contracts/renewal-brief"
    )

    const result = await generateRenewalBrief("ctr-1")
    expect(result.contractId).toBe("ctr-1")
    expect(result.primaryAsks).toHaveLength(1)
    expect(cacheRows).toHaveLength(1)
  })

  it("sends each period's qualifying spend and the term's own frequencies, not the contract's", async () => {
    aiResponse = validBriefPayload()
    const { generateRenewalBrief } = await import(
      "@/lib/actions/contracts/renewal-brief"
    )
    const ai = await import("ai")
    await generateRenewalBrief("ctr-1")
    const { prompt } = vi.mocked(ai.generateText).mock.lastCall![0] as { prompt: string }
    const json = prompt.slice(prompt.indexOf("{"), prompt.lastIndexOf("}") + 1)
    const input = JSON.parse(json)
    expect(input.terms[0]).toMatchObject({
      evaluationPeriod: "annual",
      paymentTiming: "quarterly",
      categories: ["Ortho-Joints"],
    })
    expect(prompt).not.toContain("semi_annual")
    expect(
      input.tierPeriods.map((p: { qualifyingSpend: number; tierAchieved: number; inProgress: boolean }) => [
        p.qualifyingSpend,
        p.tierAchieved,
        p.inProgress,
      ]),
    ).toEqual([
      [398_839, 0, false],
      [510_691, 0, true],
    ])
  })

  it("labels each tier's rebate in its own unit and never calls every value a fraction", async () => {
    aiResponse = validBriefPayload()
    const { generateRenewalBrief } = await import(
      "@/lib/actions/contracts/renewal-brief"
    )
    const ai = await import("ai")
    await generateRenewalBrief("ctr-1")
    const { prompt, system } = vi.mocked(ai.generateText).mock.lastCall![0] as {
      prompt: string
      system: string
    }
    const json = prompt.slice(prompt.indexOf("{"), prompt.lastIndexOf("}") + 1)
    const input = JSON.parse(json)
    expect(
      input.terms[0].tiers.map((t: { rebateLabel: string }) => t.rebateLabel),
    ).toEqual(["1.0%", "2.0%", "$30,000.00"])
    expect(system).not.toContain("tier rebateValue is stored as a fraction (e.g., 0.02 = 2%). Interpret accordingly.")
    expect(system).toContain("rebateLabel")
  })

  it("gives a contract without spend tiers its spend to date instead of tier periods", async () => {
    aiResponse = validBriefPayload()
    const timeline = await import("@/lib/contracts/accrual-timeline/build-timeline")
    vi.mocked(timeline.buildAccrualTimelineForContract).mockResolvedValueOnce({
      tierPeriods: [],
    } as never)
    const { generateRenewalBrief } = await import(
      "@/lib/actions/contracts/renewal-brief"
    )
    const ai = await import("ai")
    await generateRenewalBrief("ctr-1")
    const { prompt } = vi.mocked(ai.generateText).mock.lastCall![0] as { prompt: string }
    const input = JSON.parse(prompt.slice(prompt.indexOf("{"), prompt.lastIndexOf("}") + 1))
    expect(input.tierPeriods).toEqual([])
    expect(input.contractSpendToDate).toBe(267_023.09)
  })

  it.each([
    ["expired", "2025-06-30T00:00:00.000Z", "2025-06-30T23:59:59.999Z"],
    ["in force", "2027-06-30T00:00:00.000Z", "2026-12-10T12:00:00.000Z"],
  ])("counts spend to date on a contract %s only inside its term", async (_label, expiration, to) => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-10T12:00:00.000Z") })
    try {
      contractFindFirstImpl = () => ({ ...sampleContract(), expirationDate: new Date(expiration) })
      aiResponse = validBriefPayload()
      const timeline = await import("@/lib/contracts/accrual-timeline/build-timeline")
      vi.mocked(timeline.buildAccrualTimelineForContract).mockResolvedValueOnce({
        tierPeriods: [],
      } as never)
      const { loadContractsAccrualSpend } = await import("@/lib/contracts/contract-accrual-spend")
      const { generateRenewalBrief } = await import("@/lib/actions/contracts/renewal-brief")
      await generateRenewalBrief("ctr-1")
      const window = vi.mocked(loadContractsAccrualSpend).mock.lastCall![2]!
      expect(window.to?.toISOString()).toBe(to)
    } finally {
      vi.useRealTimers()
    }
  })

  it("returns the cached response on second call (no AI hit)", async () => {
    aiResponse = validBriefPayload()
    const { generateRenewalBrief } = await import(
      "@/lib/actions/contracts/renewal-brief"
    )
    const ai = await import("ai")

    await generateRenewalBrief("ctr-1")
    const callsAfterFirst = (
      ai.generateText as unknown as { mock: { calls: unknown[] } }
    ).mock.calls.length

    const second = await generateRenewalBrief("ctr-1")
    expect(second.contractId).toBe("ctr-1")
    expect(cacheRows).toHaveLength(1)
    const callsAfterSecond = (
      ai.generateText as unknown as { mock: { calls: unknown[] } }
    ).mock.calls.length
    expect(callsAfterSecond).toBe(callsAfterFirst)
  })

  it("bypasses the cache when forceFresh is true", async () => {
    aiResponse = validBriefPayload()
    const { generateRenewalBrief } = await import(
      "@/lib/actions/contracts/renewal-brief"
    )
    const ai = await import("ai")

    await generateRenewalBrief("ctr-1")
    const callsBefore = (
      ai.generateText as unknown as { mock: { calls: unknown[] } }
    ).mock.calls.length

    await generateRenewalBrief("ctr-1", { forceFresh: true })
    const callsAfter = (
      ai.generateText as unknown as { mock: { calls: unknown[] } }
    ).mock.calls.length
    expect(callsAfter).toBe(callsBefore + 1)
    expect(cacheRows).toHaveLength(2)
  })

  it("throws when the AI response does not match the schema", async () => {
    aiResponse = { contractId: "ctr-1" }
    const { generateRenewalBrief } = await import(
      "@/lib/actions/contracts/renewal-brief"
    )

    await expect(generateRenewalBrief("ctr-1")).rejects.toThrow(
      /generation failed/i,
    )
  })

  it("throws when the contract is not owned by the caller's facility", async () => {
    contractFindFirstImpl = () => null
    const { generateRenewalBrief } = await import(
      "@/lib/actions/contracts/renewal-brief"
    )

    await expect(generateRenewalBrief("ctr-other")).rejects.toThrow(
      /not found|not owned/i,
    )
  })

  it("passes a contractOwnershipWhere-shaped where clause to Prisma", async () => {
    aiResponse = validBriefPayload()
    const { prisma } = await import("@/lib/db")
    const { generateRenewalBrief } = await import(
      "@/lib/actions/contracts/renewal-brief"
    )

    await generateRenewalBrief("ctr-1")

    const findFirst = prisma.contract.findFirst as unknown as {
      mock: { calls: Array<[{ where: { id: string; OR: unknown[] } }]> }
    }
    const lastCall = findFirst.mock.calls[findFirst.mock.calls.length - 1]
    const where = lastCall[0].where
    expect(where.id).toBe("ctr-1")
    expect(Array.isArray(where.OR)).toBe(true)
    expect(where.OR.length).toBeGreaterThanOrEqual(1)
  })
})
