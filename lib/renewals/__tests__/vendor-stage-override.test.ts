import { describe, expect, it } from "vitest"
import {
  activeVendorRenewalStageOverride,
  countVendorRenewalStages,
  effectiveVendorRenewalStage,
  vendorRenewalStage,
  type VendorRenewalStageInput,
} from "@/lib/renewals/vendor-stages"
import { setVendorRenewalStageInputSchema } from "@/lib/validators/vendor-renewal-stage"

const base: VendorRenewalStageInput = {
  daysUntilExpiry: 400,
  status: "active",
  vendorId: "v-1",
  expirationDate: "2028-03-31T00:00:00.000Z",
  renewalStageOverride: {
    stage: "due_90",
    vendorId: "v-1",
    setForExpiration: "2028-03-31",
  },
}

describe("effectiveVendorRenewalStage", () => {
  it("uses the override when it was set against the current expiration date", () => {
    expect(vendorRenewalStage(base)).toBe("beyond_180")
    expect(effectiveVendorRenewalStage(base)).toBe("due_90")
    expect(activeVendorRenewalStageOverride(base)).toBe("due_90")
  })

  it("compares the expiration as a calendar date", () => {
    expect(
      effectiveVendorRenewalStage({ ...base, expirationDate: "2028-03-31T18:30:00.000Z" }),
    ).toBe("due_90")
    expect(
      effectiveVendorRenewalStage({ ...base, expirationDate: new Date("2028-03-31T00:00:00Z") }),
    ).toBe("due_90")
  })

  it("expired always wins, by dates or by stored status", () => {
    expect(effectiveVendorRenewalStage({ ...base, daysUntilExpiry: -1 })).toBe("expired")
    expect(effectiveVendorRenewalStage({ ...base, status: "expired" })).toBe("expired")
    expect(activeVendorRenewalStageOverride({ ...base, status: "expired" })).toBeNull()
  })

  it("drops the override when the expiration date changed", () => {
    const renewed = { ...base, expirationDate: "2029-03-31T00:00:00.000Z" }
    expect(effectiveVendorRenewalStage(renewed)).toBe("beyond_180")
    expect(activeVendorRenewalStageOverride(renewed)).toBeNull()
  })

  it("ignores an override set by another vendor", () => {
    expect(effectiveVendorRenewalStage({ ...base, vendorId: "v-2" })).toBe("beyond_180")
  })

  it("falls back to the computed stage with no override", () => {
    expect(effectiveVendorRenewalStage({ ...base, renewalStageOverride: null })).toBe("beyond_180")
    expect(effectiveVendorRenewalStage({ daysUntilExpiry: 120, status: "active" })).toBe("due_180")
  })

  it("counts stages on the effective stage", () => {
    expect(
      countVendorRenewalStages([
        base,
        { ...base, renewalStageOverride: null },
        { ...base, daysUntilExpiry: -3 },
      ]),
    ).toEqual({ all: 3, expired: 1, due_90: 1, due_180: 0, beyond_180: 1 })
  })
})

describe("setVendorRenewalStageInputSchema", () => {
  it("accepts the three manual stages and null", () => {
    for (const stage of ["due_180", "due_90", "beyond_180", null]) {
      expect(setVendorRenewalStageInputSchema.safeParse({ contractId: "c-1", stage }).success).toBe(
        true,
      )
    }
  })

  it("rejects expired and unknown stages", () => {
    expect(
      setVendorRenewalStageInputSchema.safeParse({ contractId: "c-1", stage: "expired" }).success,
    ).toBe(false)
    expect(
      setVendorRenewalStageInputSchema.safeParse({ contractId: "c-1", stage: "soon" }).success,
    ).toBe(false)
  })
})
