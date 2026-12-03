import { describe, it, expect, vi, beforeEach } from "vitest"

type Where = Record<string, unknown>

const h = vi.hoisted(() => {
  const contract = {
    id: "c-1",
    name: "Shared contract",
    vendorId: "v-1",
    additionalVendorIds: [] as string[],
    facilityId: "f-owner",
    contractFacilities: [{ facilityId: "f-2" }, { facilityId: "f-1" }],
    effectiveDate: new Date("2026-01-01"),
    expirationDate: new Date("2027-12-31"),
    contractType: "usage",
    marketShareCommitment: null,
    pricingItems: [] as unknown[],
    purchaseOrders: [] as unknown[],
    productCategory: { name: "Spine" },
    contractCategories: [] as unknown[],
    terms: [
      {
        termType: "carve_out",
        termName: "Carve out",
        appliesTo: null,
        categories: [] as string[],
        tiers: [] as unknown[],
      },
    ],
  }
  const cogWheres: Where[] = []
  const poWheres: Where[] = []
  const invoiceWheres: Where[] = []
  const rawValues: unknown[][] = []
  return { contract, cogWheres, poWheres, invoiceWheres, rawValues }
})

vi.mock("@/lib/db", () => ({
  prisma: {
    contract: {
      findFirstOrThrow: async () => h.contract,
      findUniqueOrThrow: async () => h.contract,
    },
    contractPricing: { findMany: async () => [] },
    $queryRaw: async (_strings: TemplateStringsArray, ...values: unknown[]) => {
      h.rawValues.push(values)
      return [{ id: "il-1" }]
    },
    rebate: { findMany: async () => [] },
    pOLineItem: {
      findMany: async ({ where }: { where: Where }) => {
        h.poWheres.push(where.purchaseOrder as Where)
        return []
      },
    },
    invoiceLineItem: {
      findMany: async ({ where }: { where: Where }) => {
        h.invoiceWheres.push(where.invoice as Where)
        return []
      },
    },
    cOGRecord: {
      findMany: async ({ where }: { where: Where }) => {
        h.cogWheres.push(where)
        return [{ category: "Spine" }]
      },
      aggregate: async ({ where }: { where: Where }) => {
        h.cogWheres.push(where)
        return { _sum: { extendedPrice: 0 } }
      },
    },
  },
}))

vi.mock("@/lib/actions/auth", () => ({
  requireFacility: async () => ({ facility: { id: "f-2" }, user: { id: "u-1" } }),
}))

import { getContractPerformanceHistory } from "@/lib/actions/contracts/performance-history"
import { getCarveOutRebate } from "@/lib/actions/contracts/carve-out"
import { getContractInsights } from "@/lib/actions/contracts/insights"

const everyParticipant = { in: ["f-owner", "f-1", "f-2"] }

beforeEach(() => {
  h.cogWheres.length = 0
  h.poWheres.length = 0
  h.invoiceWheres.length = 0
  h.rawValues.length = 0
})

describe("secondary contract tabs read every participating facility", () => {
  it("performance history charts COG from the owner and every linked facility", async () => {
    await getContractPerformanceHistory("c-1")
    expect(h.cogWheres).toHaveLength(1)
    expect(h.cogWheres[0].facilityId).toEqual(everyParticipant)
  })

  it("carve-out rebate reads COG from the owner and every linked facility", async () => {
    await getCarveOutRebate("c-1")
    expect(h.cogWheres).toHaveLength(1)
    expect(h.cogWheres[0].facilityId).toEqual(everyParticipant)
  })

  it("insights scope PO, invoice and COG reads to every participating facility", async () => {
    const pricingItems = h.contract.pricingItems
    h.contract.pricingItems = [{ vendorItemNo: "SPN-1", unitPrice: 10 }]
    try {
      await getContractInsights("c-1")
    } finally {
      h.contract.pricingItems = pricingItems
    }
    expect(h.poWheres.map((w) => w.facilityId)).toEqual([everyParticipant])
    expect(h.invoiceWheres.map((w) => w.facilityId)).toEqual([everyParticipant])
    expect(JSON.stringify(h.rawValues[0])).toContain('"f-owner","f-1","f-2"')
    expect(h.cogWheres.length).toBeGreaterThan(0)
    for (const where of h.cogWheres) expect(where.facilityId).toEqual(everyParticipant)
  })
})
