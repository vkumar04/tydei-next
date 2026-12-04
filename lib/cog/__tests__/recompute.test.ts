import { describe, it, expect, vi } from "vitest"
import type { Prisma } from "@/lib/generated/prisma/client"
import { recomputeMatchStatusesForVendor, loadContractsForVendor } from "../recompute"

type FakeRecord = {
  id: string
  facilityId: string
  vendorId: string | null
  vendorName: string | null
  vendorItemNo: string | null
  unitCost: number
  quantity: number
  transactionDate: Date
  matchStatus?: string
  contractId?: string | null
  contractPrice?: number | null
  isOnContract?: boolean
  savingsAmount?: number | null
  variancePercent?: number | null
  uomMismatch?: boolean
  savingsSuppressedReason?: string | null
}

function num(v: unknown): number | null {
  return v === null ? null : Number(v)
}

function makeDb(opts: {
  contracts?: Array<{
    id: string
    vendorId: string
    status: "active" | "expiring" | "expired"
    effectiveDate: Date
    expirationDate: Date | null
    facilityId: string
    contractFacilities: { facilityId: string }[]
    pricingItems: { vendorItemNo: string; unitPrice: number; listPrice: number | null }[]
  }>
  records?: FakeRecord[]
}) {
  const updates: Array<{ id: string; data: Record<string, unknown> }> = []
  const db = {
    contract: {
      findMany: vi.fn(async () => opts.contracts ?? []),
    },
    cOGRecord: {
      findMany: vi.fn(async () => opts.records ?? []),
    },
    $executeRaw: vi.fn(async (sql: Prisma.Sql) => {
      const v = sql.values
      for (let i = 0; i < v.length; i += 10) {
        updates.push({
          id: v[i] as string,
          data: {
            matchStatus: v[i + 1],
            contractId: v[i + 2],
            contractPrice: num(v[i + 3]),
            isOnContract: v[i + 4],
            savingsAmount: num(v[i + 5]),
            variancePercent: num(v[i + 6]),
            uomMismatch: v[i + 7],
            savingsSuppressedReason: v[i + 8],
            ...(v[i + 9] === null ? {} : { category: v[i + 9] }),
          },
        })
      }
      return v.length / 10
    }),
  }
  return { db, updates }
}

describe("loadContractsForVendor", () => {
  it("returns empty array when no contracts match", async () => {
    const { db } = makeDb({})
    // @ts-expect-error — fake DB shape
    const result = await loadContractsForVendor(db, "vendor-1", "fac-1")
    expect(result).toEqual([])
  })

  it("merges own-facility + contractFacilities into a de-duped list", async () => {
    const { db } = makeDb({
      contracts: [
        {
          id: "c-1",
          vendorId: "v-1",
          status: "active",
          effectiveDate: new Date("2026-01-01"),
          expirationDate: new Date("2026-12-31"),
          facilityId: "fac-1",
          contractFacilities: [{ facilityId: "fac-1" }, { facilityId: "fac-2" }],
          pricingItems: [{ vendorItemNo: "X", unitPrice: 10, listPrice: 20 }],
        },
      ],
    })
    // @ts-expect-error — fake DB shape
    const result = await loadContractsForVendor(db, "v-1", "fac-1")
    expect(result).toHaveLength(1)
    expect(result[0]!.facilityIds.sort()).toEqual(["fac-1", "fac-2"])
    expect(result[0]!.pricingItems[0]!.unitPrice).toBe(10)
  })
})

describe("recomputeMatchStatusesForVendor", () => {
  it("returns zero totals when vendor has no COG records", async () => {
    const { db } = makeDb({})
    // @ts-expect-error — fake DB shape
    const result = await recomputeMatchStatusesForVendor(db, {
      vendorId: "v-1",
      facilityId: "fac-1",
    })
    expect(result.total).toBe(0)
    expect(result.updated).toBe(0)
  })

  it("flips matching records to on_contract and updates enrichment columns", async () => {
    const { db, updates } = makeDb({
      contracts: [
        {
          id: "c-1",
          vendorId: "v-1",
          status: "active",
          effectiveDate: new Date("2026-01-01"),
          expirationDate: new Date("2026-12-31"),
          facilityId: "fac-1",
          contractFacilities: [],
          pricingItems: [{ vendorItemNo: "ITEM-A", unitPrice: 100, listPrice: 150 }],
        },
      ],
      records: [
        {
          id: "r-1",
          facilityId: "fac-1",
          vendorId: "v-1",
          vendorName: "Acme",
          vendorItemNo: "ITEM-A",
          unitCost: 100,
          quantity: 5,
          transactionDate: new Date("2026-06-15"),
        },
      ],
    })

    // @ts-expect-error — fake DB shape
    const summary = await recomputeMatchStatusesForVendor(db, {
      vendorId: "v-1",
      facilityId: "fac-1",
    })

    expect(summary.total).toBe(1)
    expect(summary.updated).toBe(1)
    expect(summary.onContract).toBe(1)

    expect(updates).toHaveLength(1)
    expect(updates[0]!.id).toBe("r-1")
    expect(updates[0]!.data).toMatchObject({
      matchStatus: "on_contract",
      contractId: "c-1",
      isOnContract: true,
    })
  })

  it("flips records to off_contract_item when vendor has no active contracts", async () => {
    const { db, updates } = makeDb({
      contracts: [],
      records: [
        {
          id: "r-1",
          facilityId: "fac-1",
          vendorId: "v-1",
          vendorName: "Acme",
          vendorItemNo: "ITEM-A",
          unitCost: 100,
          quantity: 5,
          transactionDate: new Date("2026-06-15"),
        },
      ],
    })

    // @ts-expect-error — fake DB shape
    const summary = await recomputeMatchStatusesForVendor(db, {
      vendorId: "v-1",
      facilityId: "fac-1",
    })

    expect(summary.offContract).toBe(1)
    expect(updates[0]!.data).toMatchObject({
      matchStatus: "off_contract_item",
      isOnContract: false,
      contractId: null,
    })
  })

  it("flips records to price_variance when actual exceeds contract by >2%", async () => {
    const { db, updates } = makeDb({
      contracts: [
        {
          id: "c-1",
          vendorId: "v-1",
          status: "active",
          effectiveDate: new Date("2026-01-01"),
          expirationDate: new Date("2026-12-31"),
          facilityId: "fac-1",
          contractFacilities: [],
          pricingItems: [{ vendorItemNo: "ITEM-A", unitPrice: 100, listPrice: 150 }],
        },
      ],
      records: [
        {
          id: "r-1",
          facilityId: "fac-1",
          vendorId: "v-1",
          vendorName: "Acme",
          vendorItemNo: "ITEM-A",
          unitCost: 115,
          quantity: 10,
          transactionDate: new Date("2026-06-15"),
        },
      ],
    })

    // @ts-expect-error — fake DB shape
    const summary = await recomputeMatchStatusesForVendor(db, {
      vendorId: "v-1",
      facilityId: "fac-1",
    })

    expect(summary.priceVariance).toBe(1)
    expect(updates[0]!.data).toMatchObject({
      matchStatus: "price_variance",
      isOnContract: false,
      savingsAmount: -150,
      uomMismatch: false,
    })
    expect(Number(updates[0]!.data.variancePercent)).toBeCloseTo(15, 2)
  })

  it("flips records to on_contract via the cascade vendor+date fallback when the contract has zero pricing rows (regression: Charles round-3 task 3)", async () => {
    const { db, updates } = makeDb({
      contracts: [
        {
          id: "c-empty-pricing",
          vendorId: "v-1",
          status: "active",
          effectiveDate: new Date("2026-01-01"),
          expirationDate: new Date("2026-12-31"),
          facilityId: "fac-1",
          contractFacilities: [],
          pricingItems: [],
        },
      ],
      records: [
        {
          id: "r-1",
          facilityId: "fac-1",
          vendorId: "v-1",
          vendorName: "Acme",
          vendorItemNo: "ITEM-A",
          unitCost: 100,
          quantity: 5,
          transactionDate: new Date("2026-06-15"),
        },
      ],
    })

    // @ts-expect-error — fake DB shape
    const summary = await recomputeMatchStatusesForVendor(db, {
      vendorId: "v-1",
      facilityId: "fac-1",
    })

    expect(summary.onContract).toBe(1)
    expect(summary.offContract).toBe(0)
    expect(updates[0]!.data).toMatchObject({
      matchStatus: "on_contract",
      contractId: "c-empty-pricing",
      isOnContract: true,
      contractPrice: null,
      savingsAmount: null,
    })
  })

  it("does NOT fire the cascade override when the contract has a priced catalog and the item isn't on it (oracle-parity fix)", async () => {
    const { db, updates } = makeDb({
      contracts: [
        {
          id: "c-with-pricing",
          vendorId: "v-arthrex",
          status: "active",
          effectiveDate: new Date("2024-01-01"),
          expirationDate: new Date("2026-12-31"),
          facilityId: "fac-1",
          contractFacilities: [],
          pricingItems: [
            { vendorItemNo: "AR-CATALOGUED", unitPrice: 100, listPrice: 150 },
          ],
        },
      ],
      records: [
        {
          id: "r-off",
          facilityId: "fac-1",
          vendorId: "v-arthrex",
          vendorName: "Arthrex",
          vendorItemNo: "AR-NOT-ON-SHEET",
          unitCost: 50,
          quantity: 1,
          transactionDate: new Date("2025-06-15"),
        },
      ],
    })

    // @ts-expect-error — fake DB shape
    const summary = await recomputeMatchStatusesForVendor(db, {
      vendorId: "v-arthrex",
      facilityId: "fac-1",
    })

    expect(summary.onContract).toBe(0)
    expect(summary.offContract).toBe(1)
    expect(updates[0]!.data).toMatchObject({
      matchStatus: "off_contract_item",
      isOnContract: false,
    })
  })

  it("flips records to out_of_scope when contract dates don't cover transaction", async () => {
    const { db, updates } = makeDb({
      contracts: [
        {
          id: "c-1",
          vendorId: "v-1",
          status: "active",
          effectiveDate: new Date("2027-01-01"),
          expirationDate: new Date("2027-12-31"),
          facilityId: "fac-1",
          contractFacilities: [],
          pricingItems: [{ vendorItemNo: "ITEM-A", unitPrice: 100, listPrice: 150 }],
        },
      ],
      records: [
        {
          id: "r-1",
          facilityId: "fac-1",
          vendorId: "v-1",
          vendorName: "Acme",
          vendorItemNo: "ITEM-A",
          unitCost: 100,
          quantity: 5,
          transactionDate: new Date("2026-06-15"),
        },
      ],
    })

    // @ts-expect-error — fake DB shape
    const summary = await recomputeMatchStatusesForVendor(db, {
      vendorId: "v-1",
      facilityId: "fac-1",
    })

    expect(summary.outOfScope).toBe(1)
    expect(updates[0]!.data).toMatchObject({
      matchStatus: "out_of_scope",
      isOnContract: false,
    })
  })

  it("skips rows whose enrichment columns already match and writes none", async () => {
    const { db, updates } = makeDb({
      contracts: [
        {
          id: "c-1",
          vendorId: "v-1",
          status: "active",
          effectiveDate: new Date("2026-01-01"),
          expirationDate: new Date("2026-12-31"),
          facilityId: "fac-1",
          contractFacilities: [],
          pricingItems: [{ vendorItemNo: "ITEM-A", unitPrice: 100, listPrice: 150 }],
        },
      ],
      records: [
        {
          id: "r-same",
          facilityId: "fac-1",
          vendorId: "v-1",
          vendorName: "Acme",
          vendorItemNo: "ITEM-A",
          unitCost: 115,
          quantity: 10,
          transactionDate: new Date("2026-06-15"),
          matchStatus: "price_variance",
          contractId: "c-1",
          contractPrice: 100,
          isOnContract: false,
          savingsAmount: -150,
          variancePercent: 15,
          uomMismatch: false,
          savingsSuppressedReason: null,
        },
        {
          id: "r-stale",
          facilityId: "fac-1",
          vendorId: "v-1",
          vendorName: "Acme",
          vendorItemNo: "ITEM-A",
          unitCost: 100,
          quantity: 5,
          transactionDate: new Date("2026-06-15"),
          matchStatus: "off_contract_item",
          contractId: null,
          contractPrice: null,
          isOnContract: false,
          savingsAmount: null,
          variancePercent: null,
          uomMismatch: false,
          savingsSuppressedReason: null,
        },
      ],
    })

    // @ts-expect-error
    const summary = await recomputeMatchStatusesForVendor(db, {
      vendorId: "v-1",
      facilityId: "fac-1",
    })

    expect(summary.total).toBe(2)
    expect(summary.updated).toBe(1)
    expect(summary.onContract).toBe(1)
    expect(summary.priceVariance).toBe(1)
    expect(updates.map((u) => u.id)).toEqual(["r-stale"])
    expect(db.$executeRaw).toHaveBeenCalledTimes(1)
  })

  it("issues no write statement when nothing changed", async () => {
    const { db, updates } = makeDb({
      contracts: [],
      records: [
        {
          id: "r-1",
          facilityId: "fac-1",
          vendorId: "v-1",
          vendorName: "Acme",
          vendorItemNo: "ITEM-A",
          unitCost: 100,
          quantity: 5,
          transactionDate: new Date("2026-06-15"),
          matchStatus: "off_contract_item",
          contractId: null,
          contractPrice: null,
          isOnContract: false,
          savingsAmount: null,
          variancePercent: null,
          uomMismatch: false,
          savingsSuppressedReason: null,
        },
      ],
    })

    // @ts-expect-error
    const summary = await recomputeMatchStatusesForVendor(db, {
      vendorId: "v-1",
      facilityId: "fac-1",
    })

    expect(summary.updated).toBe(0)
    expect(updates).toHaveLength(0)
    expect(db.$executeRaw).not.toHaveBeenCalled()
  })
})
