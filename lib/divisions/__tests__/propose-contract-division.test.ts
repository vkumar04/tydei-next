import { describe, it, expect } from "vitest"
import { proposeContractDivision } from "@/lib/divisions/propose-contract-division"

const divisions = [
  { id: "d-recon", categories: ["Ortho-Joints"] },
  { id: "d-instr", categories: ["Power Tools"] },
  { id: "d-empty", categories: [] },
]

const base = {
  pendingDivisionIds: [] as string[],
  cogDivisionCounts: {} as Record<string, number>,
  contractCategories: [] as string[],
  divisions,
}

describe("proposeContractDivision", () => {
  it("prefers the approved submission's stamp when no other evidence contradicts it", () => {
    expect(
      proposeContractDivision({ ...base, pendingDivisionIds: ["d-instr"] }),
    ).toMatchObject({ divisionId: "d-instr", source: "pending_contract" })
    expect(
      proposeContractDivision({
        ...base,
        pendingDivisionIds: ["d-instr"],
        cogDivisionCounts: { "d-recon": 2, "d-instr": 9 },
        contractCategories: ["Power Tools"],
      }),
    ).toMatchObject({ divisionId: "d-instr", source: "pending_contract" })
  })

  it("never lets a lone submission stamp override contradicting COG or category evidence", () => {
    expect(
      proposeContractDivision({
        ...base,
        pendingDivisionIds: ["d-instr"],
        cogDivisionCounts: { "d-recon": 50 },
      }),
    ).toEqual({ divisionId: null, reason: "submission stamp disagrees with vendor COG rows" })
    expect(
      proposeContractDivision({
        ...base,
        pendingDivisionIds: ["d-instr"],
        contractCategories: ["Ortho-Joints"],
      }),
    ).toEqual({ divisionId: null, reason: "submission stamp disagrees with contract categories" })
  })

  it("falls back to unanimous vendor COG stamps", () => {
    expect(
      proposeContractDivision({ ...base, cogDivisionCounts: { "d-recon": 12 } }),
    ).toMatchObject({ divisionId: "d-recon", source: "vendor_cog" })
  })

  it("breaks a split COG signal with the contract's category", () => {
    expect(
      proposeContractDivision({
        ...base,
        cogDivisionCounts: { "d-recon": 3, "d-instr": 9 },
        contractCategories: ["ortho-joints"],
      }),
    ).toMatchObject({ divisionId: "d-recon", source: "category" })
  })

  it("uses a single canonical category match when nothing else is stamped", () => {
    expect(
      proposeContractDivision({ ...base, contractCategories: ["POWER TOOLS"] }),
    ).toMatchObject({ divisionId: "d-instr", source: "category" })
  })

  it("ignores stamps for divisions that no longer exist", () => {
    expect(
      proposeContractDivision({ ...base, pendingDivisionIds: ["gone"], cogDivisionCounts: { gone: 4 } }),
    ).toEqual({ divisionId: null, reason: "no division evidence" })
  })

  it("leaves ambiguous and evidence-free contracts unresolved", () => {
    expect(
      proposeContractDivision({ ...base, cogDivisionCounts: { "d-recon": 1, "d-instr": 1 } }),
    ).toEqual({ divisionId: null, reason: "vendor COG rows span several divisions" })
    expect(
      proposeContractDivision({ ...base, pendingDivisionIds: ["d-recon", "d-instr"] }),
    ).toEqual({ divisionId: null, reason: "conflicting submission stamps" })
    expect(proposeContractDivision({ ...base, contractCategories: ["Spine"] })).toEqual({
      divisionId: null,
      reason: "no division evidence",
    })
  })
})
