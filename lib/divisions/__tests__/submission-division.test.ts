import { describe, it, expect } from "vitest"
import { pickSubmissionDivision } from "@/lib/divisions/submission-division"

describe("pickSubmissionDivision", () => {
  it("unrestricted callers may leave the division empty or ask for one to be verified", () => {
    expect(pickSubmissionDivision(undefined, undefined)).toEqual({ kind: "resolved", divisionId: null })
    expect(pickSubmissionDivision(undefined, null)).toEqual({ kind: "resolved", divisionId: null })
    expect(pickSubmissionDivision(undefined, "d1")).toEqual({ kind: "verify", divisionId: "d1" })
  })

  it("a caller with no divisions stamps nothing and cannot pick one", () => {
    expect(pickSubmissionDivision([], undefined)).toEqual({ kind: "resolved", divisionId: null })
    expect(() => pickSubmissionDivision([], "d1")).toThrow(/not a member/)
  })

  it("a single-division caller always gets their division", () => {
    expect(pickSubmissionDivision(["d1"], undefined)).toEqual({ kind: "resolved", divisionId: "d1" })
    expect(pickSubmissionDivision(["d1"], "d1")).toEqual({ kind: "resolved", divisionId: "d1" })
    expect(() => pickSubmissionDivision(["d1"], "d2")).toThrow(/not a member/)
  })

  it("a multi-division caller must choose one of their own divisions, regardless of order", () => {
    expect(() => pickSubmissionDivision(["d1", "d2"], undefined)).toThrow(/Choose which/)
    expect(() => pickSubmissionDivision(["d2", "d1"], null)).toThrow(/Choose which/)
    expect(() => pickSubmissionDivision(["d1", "d2"], "d3")).toThrow(/not a member/)
    expect(pickSubmissionDivision(["d2", "d1"], "d1")).toEqual({ kind: "resolved", divisionId: "d1" })
  })
})
