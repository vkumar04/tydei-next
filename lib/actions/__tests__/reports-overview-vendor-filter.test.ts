import { beforeEach, describe, expect, it, vi } from "vitest"

const contractFindMany = vi.fn()
const cogFindMany = vi.fn()
const rebateFindMany = vi.fn()

vi.mock("@/lib/db", () => ({
  prisma: {
    contract: { findMany: (...args: unknown[]) => contractFindMany(...args) },
    cOGRecord: { findMany: (...args: unknown[]) => cogFindMany(...args) },
    rebate: { findMany: (...args: unknown[]) => rebateFindMany(...args) },
  },
}))

vi.mock("@/lib/actions/auth", () => ({
  requireFacility: vi.fn(async () => ({ facility: { id: "fac-1" } })),
}))

import { getReportsOverview } from "@/lib/actions/reports/overview"
import { reportVendorFilterScope } from "@/lib/reports/vendor-filter-scope"

const groupedContract = {
  id: "c-flex",
  vendorId: "v-stryker",
  additionalVendorIds: ["v-stryker-spine", "v-stryker-endo"],
  status: "active",
  expirationDate: new Date("2027-12-31"),
  totalValue: 1000,
}

beforeEach(() => {
  contractFindMany.mockReset()
  cogFindMany.mockReset()
  rebateFindMany.mockReset()
  contractFindMany.mockResolvedValue([groupedContract])
  cogFindMany.mockResolvedValue([])
  rebateFindMany.mockResolvedValue([])
})

describe("reportVendorFilterScope", () => {
  it("covers the primary vendor and every grouped vendor of its contracts", () => {
    expect(reportVendorFilterScope("v-stryker", [groupedContract])).toEqual({
      contractIds: ["c-flex"],
      vendorIds: ["v-stryker", "v-stryker-spine", "v-stryker-endo"],
    })
  })

  it("falls back to the selected vendor alone when it has no primary contracts", () => {
    expect(reportVendorFilterScope("v-x", [])).toEqual({
      contractIds: [],
      vendorIds: ["v-x"],
    })
  })
})

describe("getReportsOverview vendor filter", () => {
  it("uses one scope for contracts, COG and rebates on a grouped contract", async () => {
    await getReportsOverview({ vendorId: "v-stryker" })

    expect(contractFindMany).toHaveBeenCalledTimes(1)
    const contractWhere = contractFindMany.mock.calls[0]?.[0]?.where
    expect(contractWhere.AND).toHaveLength(2)
    expect(contractWhere.AND[1]).toEqual({ vendorId: "v-stryker" })

    const cogWhere = cogFindMany.mock.calls[0]?.[0]?.where
    expect(cogWhere.facilityId).toBe("fac-1")
    expect(cogWhere.vendorId.in.sort()).toEqual(
      ["v-stryker", "v-stryker-endo", "v-stryker-spine"].sort(),
    )

    const rebateWhere = rebateFindMany.mock.calls[0]?.[0]?.where
    expect(rebateWhere).toMatchObject({
      facilityId: "fac-1",
      contractId: { in: ["c-flex"] },
    })
  })

  it("applies no vendor scope for All", async () => {
    await getReportsOverview({ vendorId: "all" })
    expect(cogFindMany.mock.calls[0]?.[0]?.where.vendorId).toBeUndefined()
    expect(rebateFindMany.mock.calls[0]?.[0]?.where.contractId).toBeUndefined()
  })
})
