import { describe, expect, it } from "vitest"
import {
  DIVISION_CLEAR_REFUSAL,
  FOREIGN_SOURCE_REFUSAL,
  FOREIGN_TARGET_REFUSAL,
  UNDIVISIONED_MOVE_REFUSAL,
  contractDivisionControlState,
  contractDivisionMoveRefusal,
  restrictedCallerCanMoveContract,
} from "@/lib/divisions/contract-division-move"

const RECON = { id: "d-recon", name: "Recon" }
const SPINE = { id: "d-spine", name: "Spine" }
const TRAUMA = { id: "d-trauma", name: "Trauma" }

describe("contractDivisionMoveRefusal", () => {
  it("leaves an unrestricted caller to the settings.manage gate", () => {
    expect(
      contractDivisionMoveRefusal({
        callerDivisionIds: undefined,
        currentDivisionId: null,
        targetDivisionId: null,
      }),
    ).toBeNull()
  })

  it("allows a restricted move between two of the caller's divisions", () => {
    expect(
      contractDivisionMoveRefusal({
        callerDivisionIds: ["d-recon", "d-spine"],
        currentDivisionId: "d-recon",
        targetDivisionId: "d-spine",
      }),
    ).toBeNull()
  })

  it.each([
    ["clearing", "d-recon", null, DIVISION_CLEAR_REFUSAL],
    ["an undivisioned contract", null, "d-spine", UNDIVISIONED_MOVE_REFUSAL],
    ["out of a foreign division", "d-trauma", "d-spine", FOREIGN_SOURCE_REFUSAL],
    ["into a foreign division", "d-recon", "d-trauma", FOREIGN_TARGET_REFUSAL],
  ])("refuses %s", (_label, current, target, message) => {
    expect(
      contractDivisionMoveRefusal({
        callerDivisionIds: ["d-recon", "d-spine"],
        currentDivisionId: current,
        targetDivisionId: target,
      }),
    ).toBe(message)
  })
})

describe("restrictedCallerCanMoveContract", () => {
  it("needs two divisions and a contract already in one of them", () => {
    expect(restrictedCallerCanMoveContract(["d-recon", "d-spine"], "d-recon")).toBe(true)
    expect(restrictedCallerCanMoveContract(["d-recon"], "d-recon")).toBe(false)
    expect(restrictedCallerCanMoveContract(["d-recon", "d-spine"], null)).toBe(false)
    expect(restrictedCallerCanMoveContract(["d-recon", "d-spine"], "d-trauma")).toBe(false)
  })
})

describe("contractDivisionControlState", () => {
  const base = {
    canMutate: true,
    canManageAll: false,
    isPrimaryVendor: true,
    division: RECON,
  }

  it("offers a restricted user only their own divisions and no clear", () => {
    expect(
      contractDivisionControlState({
        ...base,
        assignable: { divisions: [RECON, SPINE], restricted: true },
      }),
    ).toEqual({ mode: "select", options: [RECON, SPINE], canClear: false })
  })

  it("shows a badge to a restricted user on a contract they cannot move", () => {
    for (const assignable of [
      { divisions: [RECON], restricted: true },
      { divisions: [SPINE, TRAUMA], restricted: true },
    ]) {
      expect(contractDivisionControlState({ ...base, assignable })).toEqual({
        mode: "badge",
        division: RECON,
      })
    }
    expect(
      contractDivisionControlState({
        ...base,
        division: null,
        assignable: { divisions: [RECON, SPINE], restricted: true },
      }),
    ).toEqual({ mode: "hidden" })
  })

  it("hides the select from read-only users and secondary vendors", () => {
    const assignable = { divisions: [RECON, SPINE], restricted: true }
    expect(contractDivisionControlState({ ...base, canMutate: false, assignable }).mode).toBe("badge")
    expect(
      contractDivisionControlState({ ...base, isPrimaryVendor: false, assignable }).mode,
    ).toBe("badge")
  })

  it("keeps the super user's select with every division and a clear option", () => {
    expect(
      contractDivisionControlState({
        ...base,
        canManageAll: true,
        division: null,
        assignable: { divisions: [RECON, SPINE, TRAUMA], restricted: false },
      }),
    ).toEqual({ mode: "select", options: [RECON, SPINE, TRAUMA], canClear: true })
  })

  it("never gives an unrestricted caller without settings.manage the select", () => {
    expect(
      contractDivisionControlState({
        ...base,
        assignable: { divisions: [RECON, SPINE], restricted: false },
      }).mode,
    ).toBe("badge")
  })
})
