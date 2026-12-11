import { describe, it, expect, beforeAll, afterAll } from "vitest"
import { prisma } from "@/lib/db"
import { buildAccrualTimelineForContract } from "@/lib/contracts/accrual-timeline/build-timeline"
import { buildFacilityRebateOpportunities } from "@/lib/rebate-optimizer/facility-opportunities"
import { buildRebateForecastForContract } from "@/lib/contracts/rebate-forecast-data"
import { resolveTierBy } from "@/lib/rebates/engine/shared/determine-tier"
import { loadTermOpenWindowSpend } from "@/lib/contracts/open-period-projection"
import { loadFacilityAiContractPerformance } from "@/lib/ai/facility-contract-performance"
import { facilityCogCategoryUniverse } from "@/lib/contracts/cog-category-universe"
import { loadCarveOutSpendExclusion } from "@/lib/contracts/accrual-spend-filter"

const skip = process.env.RUN_INTEGRATION !== "1"
const d = skip ? describe.skip : describe

const MARKER = `op-parity-${Date.now()}`
const created: string[] = []
let facilityId: string
const vendorIds: string[] = []

const today = new Date()
const periodStart = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - 6, 1))
const periodEnd = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + 18, 0))
const inPeriod = (days: number) =>
  new Date(periodStart.getTime() + days * 86_400_000).toISOString().slice(0, 10)
const D = (iso: string) => new Date(`${iso}T00:00:00Z`)

type Fixture = {
  name: string
  carvedSkus: string[]
  withCarveTerm: boolean
  cog: Array<{ date: string; sku: string; amount: number }>
  unmatched?: Array<{ date: string; amount: number }>
  expected: { projected: number; spendTerm: number; tier: number; share: number }
}

const fixtures: Fixture[] = [
  {
    name: "carve-out: every SKU carved",
    carvedSkus: ["SKU-A"],
    withCarveTerm: true,
    cog: [{ date: inPeriod(10), sku: "SKU-A", amount: 80_000 }],
    expected: { projected: 8_000, spendTerm: 0, tier: 1, share: 0 },
  },
  {
    name: "partial carve: qualifies on all matched spend, pays on the non-carved share",
    carvedSkus: ["SKU-A"],
    withCarveTerm: true,
    cog: [
      { date: inPeriod(10), sku: "SKU-A", amount: 60_000 },
      { date: inPeriod(40), sku: "SKU-C", amount: 100_000 },
    ],
    expected: { projected: 15_000 + 6_000, spendTerm: 15_000, tier: 2, share: 0.625 },
  },
  {
    name: "spend only",
    carvedSkus: [],
    withCarveTerm: false,
    cog: [
      { date: inPeriod(10), sku: "SKU-C", amount: 40_000 },
      { date: inPeriod(100), sku: "SKU-C", amount: 60_000 },
    ],
    expected: { projected: 10_000, spendTerm: 10_000, tier: 1, share: 1 },
  },
  {
    name: "unmatched rows of the contract's vendor count toward tier and payout",
    carvedSkus: [],
    withCarveTerm: false,
    cog: [{ date: inPeriod(70), sku: "SKU-C", amount: 100_000 }],
    unmatched: [{ date: inPeriod(20), amount: 60_000 }],
    expected: { projected: 24_000, spendTerm: 24_000, tier: 2, share: 1 },
  },
]

async function createFixture(f: Fixture, index: number): Promise<string> {
  const effectiveStart = periodStart
  const effectiveEnd = periodEnd
  const vendorId = (await prisma.vendor.create({ data: { name: `${MARKER}-vendor-${index}` } })).id
  vendorIds.push(vendorId)
  const other = await prisma.contract.create({
    data: {
      name: `${MARKER} other contract ${index}`,
      vendorId,
      facilityId,
      contractType: "pricing_only",
      status: "active",
      effectiveDate: periodStart,
      expirationDate: periodEnd,
    },
  })
  created.push(other.id)
  const otherContractId = other.id
  const contract = await prisma.contract.create({
    data: {
      name: `${MARKER} ${f.name}`,
      vendorId,
      facilityId,
      contractType: "usage",
      status: "active",
      effectiveDate: effectiveStart,
      expirationDate: effectiveEnd,
    },
  })
  created.push(contract.id)
  await prisma.contractTerm.create({
    data: {
      contractId: contract.id,
      termName: "Spend Rebate",
      termType: "spend_rebate",
      evaluationPeriod: "annual",
      appliesTo: "all_products",
      rebateMethod: "cumulative",
      effectiveStart,
      effectiveEnd,
      tiers: {
        create: [
          { tierNumber: 1, spendMin: 0, rebateValue: 0.1, rebateType: "percent_of_spend" },
          { tierNumber: 2, spendMin: 150_000, rebateValue: 0.15, rebateType: "percent_of_spend" },
        ],
      },
    },
  })
  if (f.withCarveTerm) {
    await prisma.contractTerm.create({
      data: {
        contractId: contract.id,
        termName: "Carve-Out",
        termType: "carve_out",
        evaluationPeriod: "annual",
        appliesTo: "specific_items",
        rebateMethod: "cumulative",
        effectiveStart,
        effectiveEnd,
      },
    })
  }
  const skus = new Set([...f.carvedSkus, ...f.cog.map((c) => c.sku)])
  for (const sku of skus) {
    await prisma.contractPricing.create({
      data: {
        contractId: contract.id,
        vendorItemNo: sku,
        unitPrice: 1000,
        carveOutPercent: f.carvedSkus.includes(sku) ? 0.1 : null,
      },
    })
  }
  await prisma.cOGRecord.createMany({
    data: [
      ...f.cog.map((c, i) => ({
        facilityId,
        vendorId,
        contractId: contract.id,
        matchStatus: "on_contract" as const,
        inventoryNumber: `${MARKER}-${contract.id}-${i}`,
        inventoryDescription: MARKER,
        vendorItemNo: c.sku,
        category: "Sports Medicine",
        quantity: 1,
        unitCost: c.amount,
        extendedPrice: c.amount,
        transactionDate: D(c.date),
      })),
      ...(f.unmatched ?? []).map((u, i) => ({
        facilityId,
        vendorId,
        contractId: null,
        matchStatus: "off_contract_item" as const,
        inventoryNumber: `${MARKER}-${contract.id}-unmatched-${i}`,
        inventoryDescription: MARKER,
        vendorItemNo: "SKU-U",
        category: "Sports Medicine",
        quantity: 1,
        unitCost: u.amount,
        extendedPrice: u.amount,
        transactionDate: D(u.date),
      })),
      {
        facilityId,
        vendorId,
        contractId: otherContractId,
        matchStatus: "on_contract" as const,
        inventoryNumber: `${MARKER}-${contract.id}-other`,
        inventoryDescription: MARKER,
        vendorItemNo: "SKU-OTHER",
        category: "Sports Medicine",
        quantity: 1,
        unitCost: 900_000,
        extendedPrice: 900_000,
        transactionDate: D(inPeriod(50)),
      },
    ],
  })
  return contract.id
}

d("open-period projection surfaces agree (real DB)", () => {
  beforeAll(async () => {
    const fac =
      (await prisma.facility.findFirst({ where: { name: "Lighthouse Surgical Center" } })) ??
      (await prisma.facility.findFirstOrThrow({ orderBy: { createdAt: "asc" } }))
    facilityId = fac.id
  })

  afterAll(async () => {
    await prisma.cOGRecord.deleteMany({ where: { inventoryDescription: MARKER } })
    for (const id of created) {
      await prisma.rebate.deleteMany({ where: { contractId: id } }).catch(() => {})
      await prisma.contractPricing.deleteMany({ where: { contractId: id } }).catch(() => {})
      await prisma.contractTier.deleteMany({ where: { term: { contractId: id } } }).catch(() => {})
      await prisma.contractTerm.deleteMany({ where: { contractId: id } }).catch(() => {})
      await prisma.contract.delete({ where: { id } }).catch(() => {})
    }
    await prisma.vendor.deleteMany({ where: { id: { in: vendorIds } } }).catch(() => {})
    await prisma.$disconnect()
  })

  for (const [index, f] of fixtures.entries()) {
    it(`${f.name}: timeline, optimizer, forecast, tier progress and the AI tools agree`, async () => {
      const contractId = await createFixture(f, index)
      const contract = await prisma.contract.findUniqueOrThrow({
        where: { id: contractId },
        include: {
          terms: {
            include: { tiers: { orderBy: { tierNumber: "asc" } } },
            orderBy: { createdAt: "asc" },
          },
          productCategory: { select: { name: true } },
          contractFacilities: { select: { facilityId: true } },
        },
      })
      const now = new Date()
      const timeline = await buildAccrualTimelineForContract(contract, facilityId, { spendBasis: "accrual" })
      const projected = Number(timeline.totals.projected)
      expect(projected).toBeCloseTo(f.expected.projected, 2)

      const spendTerm = contract.terms.find((t) => t.termType === "spend_rebate")!
      const state = timeline.openPeriods.find((p) => p.termId === spendTerm.id)!
      expect(state.projected).toBeCloseTo(f.expected.spendTerm, 2)
      expect(state.share).toBeCloseTo(f.expected.share, 6)
      expect(state.tierAchieved).toBe(f.expected.tier)
      expect(
        resolveTierBy(state.qualifyingSpend, spendTerm.tiers, (t) => Number(t.spendMin), "EXCLUSIVE")
          ?.tierNumber,
      ).toBe(f.expected.tier)
      const latestMatched = f.cog.map((c) => c.date).sort().at(-1)!
      expect(state.latestSpendDate).toBe(`${latestMatched}T00:00:00.000Z`)

      for (const carveOutExclusion of [null, await loadCarveOutSpendExclusion(contract.id, contract.terms)]) {
        const window = await loadTermOpenWindowSpend({
          contract,
          term: spendTerm,
          facilityIds: [facilityId],
          cogCategoryUniverse: await facilityCogCategoryUniverse([facilityId]),
          carveOutExclusion,
          asOf: now,
          callerFacilityId: facilityId,
          spendBasis: "accrual",
        })
        expect(window.qualifying).toBeCloseTo(state.qualifyingSpend, 2)
        expect(window.paying).toBeCloseTo(carveOutExclusion ? state.payingSpend : state.qualifyingSpend, 2)
        expect(window.quantity).toBe(
          (carveOutExclusion ? f.cog.filter((c) => !f.carvedSkus.includes(c.sku)).length : f.cog.length) +
            (f.unmatched?.length ?? 0),
        )
        expect(window.latestSpendDate).toBe(state.latestSpendDate)
      }

      const opportunities = (await buildFacilityRebateOpportunities(facilityId, now)).filter(
        (o) => o.contractId === contractId,
      )
      expect(opportunities).toHaveLength(1)
      expect(opportunities[0]!.contractProjected).toBeCloseTo(projected, 2)
      expect(opportunities[0]!.currentRebate).toBeCloseTo(f.expected.spendTerm, 2)
      expect(opportunities[0]!.currentTier).toBe(f.expected.tier)

      const forecast = await buildRebateForecastForContract(contractId, facilityId, 12, now)
      expect(forecast.openPeriodProjected).toBeCloseTo(projected, 2)

      const ai = await loadFacilityAiContractPerformance(contractId, facilityId, now)
      expect(ai).not.toBeNull()
      expect(ai!.projectedOpenPeriodRebate ?? 0).toBeCloseTo(projected, 2)
      const aiSpendTerm = ai!.openPeriods.find((t) => t.termId === spendTerm.id)!
      expect(aiSpendTerm.projectedRebate).toBeCloseTo(state.projected, 2)
      expect(aiSpendTerm.currentTier).toBe(state.tierAchieved)
      expect(aiSpendTerm.tierSpend).toBeCloseTo(state.tierSpend, 2)
    })
  }
})
