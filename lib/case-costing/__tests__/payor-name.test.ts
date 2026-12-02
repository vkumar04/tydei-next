import { describe, it, expect } from "vitest"
import {
  canonicalizePayorName,
  countDistinctPayors,
  samePayorName,
} from "../payor-name"
import { mergePayorCptRates, payorCptRateKey } from "../payor-cpt-rates-merge"

describe("canonicalizePayorName", () => {
  it("folds the two prod spellings of Anthem to one key", () => {
    expect(
      canonicalizePayorName(
        "Anthem Health Plans, Inc. dba Anthem Blue Cross and Blue Shield",
      ),
    ).toBe(
      canonicalizePayorName(
        "Anthem Health Plans, Inc., dba Anthem Blue Cross and Blue Shield",
      ),
    )
  })

  it("strips punctuation, collapses whitespace and case-folds", () => {
    expect(canonicalizePayorName("  AETNA,  Inc. ")).toBe("aetna inc")
    expect(canonicalizePayorName("Blue Cross & Blue Shield")).toBe(
      "blue cross and blue shield",
    )
    expect(canonicalizePayorName("Café Health")).toBe("cafe health")
  })

  it("keeps word boundaries, so different spellings stay distinct", () => {
    expect(samePayorName("UnitedHealthcare", "United Healthcare")).toBe(false)
  })

  it("does not strip corporate suffixes", () => {
    expect(samePayorName("Aetna", "Aetna Inc")).toBe(false)
  })

  it("never treats two blank names as the same payor", () => {
    expect(samePayorName("", " , ")).toBe(false)
    expect(countDistinctPayors([{ payorName: "" }, { payorName: "  " }])).toBe(0)
  })
})

describe("mergePayorCptRates", () => {
  it("keys by normalized CPT code and effective day", () => {
    expect(payorCptRateKey({ cpt: " 0001t " })).toBe("0001T|")
    expect(payorCptRateKey({ cptCode: "29881", effectiveDate: "2024-06-01T00:00:00Z" })).toBe(
      "29881|2024-06-01",
    )
  })

  it("replaces in place, appends new keys, and counts each", () => {
    const merged = mergePayorCptRates(
      [
        { cptCode: "A", rate: 1 },
        { cptCode: "B", rate: 2 },
      ],
      [
        { cptCode: "a", rate: 10 },
        { cptCode: "C", rate: 3 },
      ],
    )
    expect(merged.rates).toEqual([
      { cptCode: "a", rate: 10 },
      { cptCode: "B", rate: 2 },
      { cptCode: "C", rate: 3 },
    ])
    expect(merged.added).toBe(1)
    expect(merged.replaced).toBe(1)
  })

  it("tolerates a non-array stored value", () => {
    expect(mergePayorCptRates({}, [{ cptCode: "A", rate: 1 }]).rates).toHaveLength(1)
  })
})
