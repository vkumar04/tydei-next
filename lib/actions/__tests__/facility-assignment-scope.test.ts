import { describe, it, expect } from "vitest"
import { contractsOwnedByFacilities } from "../contracts-auth"

describe("contractsOwnedByFacilities (enterprise facility scope)", () => {
  it("returns an OR-of-`in` over both the primary and join facility", () => {
    const where = contractsOwnedByFacilities(["fac-1", "fac-2", "fac-3"])
    expect(where.OR).toEqual([
      { facilityId: { in: ["fac-1", "fac-2", "fac-3"] } },
      { contractFacilities: { some: { facilityId: { in: ["fac-1", "fac-2", "fac-3"] } } } },
    ])
    expect("id" in where).toBe(false)
  })

  it("matches a single-facility scope (scoped user with only their home facility)", () => {
    const where = contractsOwnedByFacilities(["fac-1"])
    expect(where.OR).toEqual([
      { facilityId: { in: ["fac-1"] } },
      { contractFacilities: { some: { facilityId: { in: ["fac-1"] } } } },
    ])
  })

  it("matches NOTHING for an empty set (no assignments ⇒ no contracts)", () => {
    const where = contractsOwnedByFacilities([])
    expect(where.OR).toEqual([
      { facilityId: { in: [] } },
      { contractFacilities: { some: { facilityId: { in: [] } } } },
    ])
  })
})
