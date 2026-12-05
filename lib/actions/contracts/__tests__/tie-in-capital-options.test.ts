import { describe, it, expect, vi, beforeEach } from "vitest"

type Row = {
  id: string
  name: string
  contractNumber: string | null
  facilityId: string | null
  vendorId: string
  contractType: string
}

const state = vi.hoisted(() => ({ rows: [] as Row[], lastWhere: null as unknown }))

vi.mock("@/lib/db", () => ({
  prisma: {
    contract: {
      findMany: async ({
        where,
      }: {
        where: {
          facilityId: string
          vendorId: string
          contractType: string
          NOT?: { id: string }
        }
      }) => {
        state.lastWhere = where
        return state.rows
          .filter(
            (r) =>
              r.facilityId === where.facilityId &&
              r.vendorId === where.vendorId &&
              r.contractType === where.contractType &&
              r.id !== where.NOT?.id,
          )
          .map(({ id, name, contractNumber }) => ({ id, name, contractNumber }))
      },
    },
  },
}))
vi.mock("@/lib/actions/auth", () => ({
  requireFacility: vi.fn(async () => ({ facility: { id: "fac-1" }, user: { id: "u-1" } })),
}))
vi.mock("@/lib/actions/contracts-vendor-auth", () => ({
  contractsPrimaryOwnedByVendor: vi.fn(() => ({})),
}))

import { getTieInCapitalLinkOptions } from "@/lib/actions/contracts/tie-in-capital-options"
import { showTieInCapitalLinkField } from "@/components/contracts/contract-form"

beforeEach(() => {
  state.rows = [
    { id: "cap-own", name: "Own capital", contractNumber: "C-1", facilityId: "fac-1", vendorId: "v-1", contractType: "capital" },
    { id: "cap-other-vendor", name: "Other vendor", contractNumber: null, facilityId: "fac-1", vendorId: "v-2", contractType: "capital" },
    { id: "cap-other-facility", name: "Shared", contractNumber: null, facilityId: "fac-2", vendorId: "v-1", contractType: "capital" },
    { id: "usage-own", name: "Usage", contractNumber: null, facilityId: "fac-1", vendorId: "v-1", contractType: "usage" },
    { id: "self", name: "Self", contractNumber: null, facilityId: "fac-1", vendorId: "v-1", contractType: "capital" },
  ]
})

describe("getTieInCapitalLinkOptions", () => {
  it("lists only capital contracts the caller's facility owns with the same vendor", async () => {
    const options = await getTieInCapitalLinkOptions("v-1", null)
    expect(options.map((o) => o.id).sort()).toEqual(["cap-own", "self"])
    expect(state.lastWhere).toMatchObject({
      facilityId: "fac-1",
      vendorId: "v-1",
      contractType: "capital",
    })
  })

  it("leaves out the contract being edited", async () => {
    const options = await getTieInCapitalLinkOptions("v-1", "self")
    expect(options.map((o) => o.id)).toEqual(["cap-own"])
  })

  it("rejects an empty vendor id", async () => {
    await expect(getTieInCapitalLinkOptions("", null)).rejects.toThrow()
  })
})

describe("showTieInCapitalLinkField", () => {
  it("shows the field for a tie-in, or whenever a link is stored so it can be cleared", () => {
    expect(showTieInCapitalLinkField("tie_in", null)).toBe(true)
    expect(showTieInCapitalLinkField("usage", "cap-own")).toBe(true)
    expect(showTieInCapitalLinkField("usage", null)).toBe(false)
    expect(showTieInCapitalLinkField("capital", undefined)).toBe(false)
  })
})
