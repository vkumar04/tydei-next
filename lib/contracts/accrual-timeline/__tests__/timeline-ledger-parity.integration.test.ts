import { describe, it, expect, beforeAll, afterAll } from "vitest"
import { prisma } from "@/lib/db"
import { recomputeAccrualForContractWithFacility } from "@/lib/contracts/recompute/accrual-engine"
import { buildAccrualTimelineForContract } from "@/lib/contracts/accrual-timeline/build-timeline"
import { sumEarnedRebatesLifetime } from "@/lib/contracts/rebate-earned-filter"

const skip = process.env.RUN_INTEGRATION !== "1"
const d = skip ? describe.skip : describe

const MARKER = `tl-parity-${Date.now()}`
const created: string[] = []
let facilityId: string
let vendorId: string

const D = (iso: string) => new Date(`${iso}T00:00:00Z`)

type Fixture = {
  name: string
  carvedSkus: string[]
  withSpendTerm: boolean
  withCarveTerm: boolean
  cog: Array<{ date: string; sku: string; amount: number }>
}

const fixtures: Fixture[] = [
  {
    name: "every SKU carved + spend term",
    carvedSkus: ["SKU-A", "SKU-B"],
    withSpendTerm: true,
    withCarveTerm: true,
    cog: [
      { date: "2025-02-10", sku: "SKU-A", amount: 200_000 },
      { date: "2025-07-10", sku: "SKU-B", amount: 150_000 },
      { date: "2026-03-10", sku: "SKU-A", amount: 80_000 },
    ],
  },
  {
    name: "partial carve-out + paying spend term",
    carvedSkus: ["SKU-A"],
    withSpendTerm: true,
    withCarveTerm: true,
    cog: [
      { date: "2025-02-10", sku: "SKU-A", amount: 100_000 },
      { date: "2025-05-10", sku: "SKU-C", amount: 300_000 },
      { date: "2026-04-10", sku: "SKU-C", amount: 60_000 },
    ],
  },
  {
    name: "carve-out only",
    carvedSkus: ["SKU-A"],
    withSpendTerm: false,
    withCarveTerm: true,
    cog: [{ date: "2025-03-10", sku: "SKU-A", amount: 90_000 }],
  },
  {
    name: "spend only",
    carvedSkus: [],
    withSpendTerm: true,
    withCarveTerm: false,
    cog: [
      { date: "2025-06-10", sku: "SKU-C", amount: 250_000 },
      { date: "2026-02-10", sku: "SKU-C", amount: 40_000 },
    ],
  },
]

async function createFixture(f: Fixture): Promise<string> {
  const effectiveStart = D("2025-01-01")
  const effectiveEnd = D("2027-12-31")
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
  if (f.withSpendTerm) {
    await prisma.contractTerm.create({
      data: {
        contractId: contract.id,
        termName: "Merit Rebate",
        termType: "spend_rebate",
        evaluationPeriod: "annual",
        appliesTo: "all_products",
        rebateMethod: "cumulative",
        effectiveStart,
        effectiveEnd,
        tiers: {
          create: [
            {
              tierNumber: 1,
              spendMin: 0,
              spendMax: 1_499_999,
              rebateValue: 0.1,
              rebateType: "percent_of_spend",
            },
            {
              tierNumber: 2,
              spendMin: 1_500_000,
              rebateValue: 0.15,
              rebateType: "percent_of_spend",
            },
          ],
        },
      },
    })
  }
  if (f.withCarveTerm) {
    await prisma.contractTerm.create({
      data: {
        contractId: contract.id,
        termName: "Carve-Out (from pricing file)",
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
    data: f.cog.map((c, i) => ({
      facilityId,
      vendorId,
      contractId: contract.id,
      matchStatus: "on_contract" as const,
      inventoryNumber: `${MARKER}-${i}`,
      inventoryDescription: MARKER,
      vendorItemNo: c.sku,
      category: "Sports Medicine",
      quantity: 1,
      unitCost: c.amount,
      extendedPrice: c.amount,
      transactionDate: D(c.date),
    })),
  })
  return contract.id
}

d("accrual timeline ↔ engine-written ledger parity (real DB)", () => {
  beforeAll(async () => {
    const fac =
      (await prisma.facility.findFirst({
        where: { name: "Lighthouse Surgical Center" },
      })) ?? (await prisma.facility.findFirstOrThrow({ orderBy: { createdAt: "asc" } }))
    facilityId = fac.id
    vendorId = (await prisma.vendor.findFirstOrThrow({ orderBy: { createdAt: "asc" } })).id
  })

  afterAll(async () => {
    await prisma.cOGRecord.deleteMany({ where: { inventoryDescription: MARKER } })
    for (const id of created) {
      await prisma.rebate.deleteMany({ where: { contractId: id } }).catch(() => {})
      await prisma.contractTier
        .deleteMany({ where: { term: { contractId: id } } })
        .catch(() => {})
      await prisma.contractTerm.deleteMany({ where: { contractId: id } }).catch(() => {})
      await prisma.contract.delete({ where: { id } }).catch(() => {})
    }
    await prisma.$disconnect()
  })

  for (const f of fixtures) {
    it(`${f.name}: closed-period earned equals the persisted ledger`, async () => {
      const contractId = await createFixture(f)
      await recomputeAccrualForContractWithFacility(contractId, facilityId)
      const contract = await prisma.contract.findUniqueOrThrow({
        where: { id: contractId },
        include: {
          terms: {
            include: { tiers: { orderBy: { tierNumber: "asc" } } },
            orderBy: { createdAt: "asc" },
          },
          productCategory: { select: { name: true } },
        },
      })
      const timeline = await buildAccrualTimelineForContract(contract, facilityId, { spendBasis: "accrual" })
      const ledger = await prisma.rebate.findMany({
        where: { contractId },
        select: { rebateEarned: true, payPeriodEnd: true },
      })
      const ledgerEarned = sumEarnedRebatesLifetime(ledger)
      const monthRows = (
        timeline.rows as Array<{
          accruedAmount: number
          projectedAmount?: number
          isPeriodSubtotal?: boolean
        }>
      ).filter((r) => !r.isPeriodSubtotal)
      const closedRowEarned = monthRows.reduce(
        (s, r) => s + Number(r.accruedAmount) - Number(r.projectedAmount ?? 0),
        0,
      )

      expect(ledgerEarned).toBeGreaterThan(0)
      expect(timeline.totals.earned).toBeCloseTo(ledgerEarned, 2)
      expect(closedRowEarned).toBeCloseTo(ledgerEarned, 2)
    })
  }
})
