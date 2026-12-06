import { describe, it, expect } from "vitest"
import type { PrismaClient } from "@/lib/generated/prisma/client"
import type { Facilities } from "../health-systems"
import type { Vendors } from "../vendors"
import type { Categories } from "../categories"
import type { Users } from "../users"
import { seedContracts } from "../contracts"

type SeededTier = {
  tierNumber: number
  spendMin?: number
  spendMax?: number | null
  marketShareMin?: number | null
  marketShareMax?: number | null
}

type SeededTerm = { termName: string; termType: string; tiers: SeededTier[] }

const THRESHOLD_PERCENT_TERM_TYPES = new Set(["market_share", "compliance_rebate"])

function idProxy<T>(prefix: string): T {
  return new Proxy(
    {},
    { get: (_target, key) => ({ id: `${prefix}-${String(key)}` }) },
  ) as T
}

async function captureSeededTerms(): Promise<SeededTerm[]> {
  const terms = new Map<string, SeededTerm>()
  let counter = 0
  const genericModel = new Proxy(
    {},
    {
      get: () => async (args?: { data?: Record<string, unknown> }) => {
        counter += 1
        return { id: `row-${counter}`, ...args?.data }
      },
    },
  )
  const prisma = new Proxy(
    {
      contractTerm: {
        create: async ({ data }: { data: { termName: string; termType: string } }) => {
          counter += 1
          const id = `term-${counter}`
          terms.set(id, { termName: data.termName, termType: data.termType, tiers: [] })
          return { id, ...data }
        },
      },
      contractTier: {
        createMany: async ({ data }: { data: Array<SeededTier & { termId: string }> }) => {
          for (const tier of data) terms.get(tier.termId)?.tiers.push(tier)
          return { count: data.length }
        },
      },
    },
    {
      get: (target, key) =>
        key in target ? target[key as keyof typeof target] : genericModel,
    },
  ) as unknown as PrismaClient

  await seedContracts(prisma, {
    facilities: idProxy<Facilities>("fac"),
    vendors: idProxy<Vendors>("ven"),
    categories: idProxy<Categories>("cat"),
    users: idProxy<Users>("usr"),
  })
  return [...terms.values()]
}

describe("seeded market-share and compliance tiers", () => {
  it("store their percentage thresholds in spendMin, the field the engine reads", async () => {
    const terms = (await captureSeededTerms()).filter((t) =>
      THRESHOLD_PERCENT_TERM_TYPES.has(t.termType),
    )
    expect(terms.length).toBeGreaterThan(0)
    for (const term of terms) {
      const mins = term.tiers.map((t) => Number(t.spendMin ?? 0))
      expect(mins.some((m) => m > 0), `${term.termName}: every tier starts at 0`).toBe(true)
      for (const tier of term.tiers) {
        const min = Number(tier.spendMin ?? 0)
        expect(min, `${term.termName} tier ${tier.tierNumber} spendMin`).toBeGreaterThanOrEqual(0)
        expect(min, `${term.termName} tier ${tier.tierNumber} spendMin`).toBeLessThanOrEqual(100)
        expect(tier.spendMax == null || Number(tier.spendMax) <= 100).toBe(true)
      }
      const sorted = [...term.tiers].sort((a, b) => a.tierNumber - b.tierNumber)
      for (let i = 1; i < sorted.length; i++) {
        expect(Number(sorted[i].spendMin ?? 0)).toBeGreaterThan(Number(sorted[i - 1].spendMin ?? 0))
      }
    }
  })

  it("keeps the displayed market-share bounds equal to the engine thresholds", async () => {
    const marketShare = (await captureSeededTerms()).filter((t) => t.termType === "market_share")
    expect(marketShare.length).toBeGreaterThan(0)
    for (const term of marketShare) {
      for (const tier of term.tiers) {
        expect(Number(tier.spendMin ?? 0)).toBe(Number(tier.marketShareMin ?? tier.spendMin ?? 0))
        expect(tier.spendMax ?? null).toBe(tier.marketShareMax ?? tier.spendMax ?? null)
      }
    }
  })
})
