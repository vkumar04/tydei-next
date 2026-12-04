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
import { contractsOwnedByFacility } from "@/lib/actions/contracts-auth"
import { engineEligibleContractWhere } from "@/lib/contracts/lifecycle-status"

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
  it("covers the selected vendor's own COG plus anything matched to its primary contracts", () => {
    expect(reportVendorFilterScope("v-stryker", [groupedContract])).toEqual({
      contractIds: ["c-flex"],
      cogWhere: {
        OR: [{ vendorId: "v-stryker" }, { contractId: { in: ["c-flex"] } }],
      },
    })
  })

  it("keeps the selected vendor's COG when it has no primary contracts", () => {
    expect(reportVendorFilterScope("v-x", [])).toEqual({
      contractIds: [],
      cogWhere: { OR: [{ vendorId: "v-x" }, { contractId: { in: [] } }] },
    })
  })
})

describe("getReportsOverview vendor filter", () => {
  it("uses one scope for contracts, COG and rebates on a grouped contract", async () => {
    await getReportsOverview({ vendorId: "v-stryker" })

    expect(contractFindMany).toHaveBeenCalledTimes(1)
    const contractWhere = contractFindMany.mock.calls[0]?.[0]?.where
    expect(contractWhere.AND).toEqual([contractsOwnedByFacility("fac-1"), { vendorId: "v-stryker" }])

    const cogWhere = cogFindMany.mock.calls[0]?.[0]?.where
    expect(cogWhere.facilityId).toBe("fac-1")
    expect(cogWhere.vendorId).toBeUndefined()
    expect(cogWhere.OR).toEqual([
      { vendorId: "v-stryker" },
      { contractId: { in: ["c-flex"] } },
    ])

    const rebateWhere = rebateFindMany.mock.calls[0]?.[0]?.where
    expect(rebateWhere).toEqual({
      facilityId: "fac-1",
      contract: engineEligibleContractWhere(),
      contractId: { in: ["c-flex"] },
    })
  })

  it("applies no vendor scope for All", async () => {
    await getReportsOverview({ vendorId: "all" })
    expect(cogFindMany.mock.calls[0]?.[0]?.where.OR).toBeUndefined()
    expect(rebateFindMany.mock.calls[0]?.[0]?.where.contractId).toBeUndefined()
    expect(contractFindMany.mock.calls[0]?.[0]?.where).toEqual(contractsOwnedByFacility("fac-1"))
  })
})
