import { describe, it, expect, vi, beforeEach } from "vitest"

const { recomputeMock } = vi.hoisted(() => ({
  recomputeMock: vi.fn(),
}))

vi.mock("@/lib/cog/recompute", () => ({
  recomputeMatchStatusesForVendor: (...args: unknown[]) => recomputeMock(...args),
}))

import { seedCOGRecords } from "../cog-records"
import { seedCOGForContracts } from "../cog-for-contracts"

beforeEach(() => {
  recomputeMock.mockReset()
  recomputeMock.mockResolvedValue({
    total: 0,
    updated: 0,
    onContract: 0,
    priceVariance: 0,
    offContract: 0,
    outOfScope: 0,
    unknownVendor: 0,
  })
})

function makeFakePrisma() {
  const created: Array<{ facilityId: string; vendorId: string; vendorItemNo: string }> = []
  const prisma = {
    cOGRecord: {
      create: vi.fn(async ({ data }: { data: { facilityId: string; vendorId: string; vendorItemNo: string } }) => {
        created.push({
          facilityId: data.facilityId,
          vendorId: data.vendorId,
          vendorItemNo: data.vendorItemNo,
        })
        return { id: `cog-${created.length}`, ...data }
      }),
      createMany: vi.fn(
        async ({ data }: { data: Array<{ facilityId: string; vendorId: string; vendorItemNo: string }> }) => {
          for (const row of data) {
            created.push({
              facilityId: row.facilityId,
              vendorId: row.vendorId,
              vendorItemNo: row.vendorItemNo,
            })
          }
          return { count: data.length }
        },
      ),
    },
    contract: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    contractPeriod: {
      create: vi.fn(async ({ data }: { data: unknown }) => ({ id: "p-1", ...(data as object) })),
    },
    rebate: {
      create: vi.fn(async ({ data }: { data: unknown }) => ({ id: "r-1", ...(data as object) })),
    },
  }
  return { prisma, created }
}

describe("seedCOGRecords — post-seed recompute (W2.A.1 H-F)", () => {
  it("invokes recomputeMatchStatusesForVendor once per distinct (vendorId, facilityId) pair", async () => {
    const { prisma, created } = makeFakePrisma()

    const f = {
      lighthouseSurgical: { id: "fac-LS" },
      lighthouseCommunity: { id: "fac-LC" },
      heritageRegional: { id: "fac-HR" },
      austinSpine: { id: "fac-AS" },
      summitGeneral: { id: "fac-SG" },
      rockyMountain: { id: "fac-RM" },
      portlandOrtho: { id: "fac-PO" },
      heritagePediatrics: { id: "fac-HP" },
    }
    const v = {
      stryker: { id: "v-stryker" },
      medtronic: { id: "v-medtronic" },
      smithNephew: { id: "v-sn" },
      arthrex: { id: "v-arthrex" },
      depuySynthes: { id: "v-dps" },
      zimmerBiomet: { id: "v-zb" },
      integra: { id: "v-integra" },
      conmed: { id: "v-conmed" },
      nuvasive: { id: "v-nuv" },
      hologic: { id: "v-hologic" },
    }

    // @ts-expect-error — fake prisma shape is narrower than PrismaClient
    await seedCOGRecords(prisma, {
      facilities: f,
      vendors: v,
    })

    expect(created.length).toBeGreaterThan(0)
    const uniquePairs = new Set(
      created.map((r) => `${r.vendorId}|${r.facilityId}`),
    )
    expect(recomputeMock).toHaveBeenCalledTimes(uniquePairs.size)

    for (const call of recomputeMock.mock.calls) {
      const [db, arg] = call as [
        unknown,
        { vendorId: string; facilityId: string },
      ]
      expect(db).toBe(prisma)
      expect(typeof arg.vendorId).toBe("string")
      expect(typeof arg.facilityId).toBe("string")
    }

    const invokedPairs = new Set(
      recomputeMock.mock.calls.map((call) => {
        const arg = (call as unknown[])[1] as {
          vendorId: string
          facilityId: string
        }
        return `${arg.vendorId}|${arg.facilityId}`
      }),
    )
    expect(invokedPairs).toEqual(uniquePairs)
  })
})

describe("seedCOGForContracts — post-seed recompute (W2.A.1 H-F)", () => {
  it("invokes recomputeMatchStatusesForVendor for each (vendor × facility) pair created", async () => {
    const { prisma, created } = makeFakePrisma()

    prisma.contract.findMany.mockResolvedValueOnce([
      {
        id: "c-1",
        vendorId: "v-stryker",
        vendorName: "Stryker",
        vendor: { id: "v-stryker", name: "Stryker" },
        contractType: "rebate",
        facilityId: "fac-LS",
        effectiveDate: new Date("2026-01-01"),
        expirationDate: new Date("2026-12-31"),
        contractFacilities: [{ facilityId: "fac-LC" }],
        terms: [
          {
            tiers: [
              { tierNumber: 1, spendMin: 100000, rebateValue: 0.02 },
            ],
          },
        ],
      },
    ])

    // @ts-expect-error — fake prisma shape
    await seedCOGForContracts(prisma)

    expect(created.length).toBeGreaterThan(0)
    const uniquePairs = new Set(
      created.map((r) => `${r.vendorId}|${r.facilityId}`),
    )
    expect(uniquePairs.size).toBeGreaterThanOrEqual(2)
    expect(recomputeMock).toHaveBeenCalledTimes(uniquePairs.size)

    const invokedPairs = new Set(
      recomputeMock.mock.calls.map((call) => {
        const arg = (call as unknown[])[1] as {
          vendorId: string
          facilityId: string
        }
        return `${arg.vendorId}|${arg.facilityId}`
      }),
    )
    expect(invokedPairs).toEqual(uniquePairs)
  })
})
