import { describe, it, expect } from "vitest"
import {
  getMedicareAscRate,
  getAllMedicareAscRates,
  effectiveReimbursementPerCase,
  createMedicareRateResolver,
  listEffectiveMedicareRates,
  MEDICARE_RATE_NEEDED_TITLE,
  medicarePricedCaseInputs,
  medicareRateCoverageLabel,
  medicareRateMissing,
  splitMedicareVolume,
  usesBuiltInMedicareRates,
  NO_DEFAULT_MEDICARE_RATE_LABEL,
  DEFAULT_PERCENT_OF_MEDICARE,
  BUILT_IN_MEDICARE_RATES_SOURCE_LABEL,
  BUILT_IN_MEDICARE_TABLE_NAME,
} from "../medicare-asc-rates"

describe("medicare-asc-rates", () => {
  it("carries the CMS CY2026 ASC Addendum AA national unadjusted rate for every built-in CPT", () => {
    const expected: Record<string, number> = {
      "CPT 27447": 9_393.16,
      "CPT 27130": 9_614.11,
      "CPT 27446": 9_213.82,
      "CPT 27487": 13_964.28,
      "CPT 29827": 3_695.53,
      "CPT 23472": 13_911.66,
      "CPT 29888": 4_817.25,
      "CPT 29882": 1_644.87,
      "CPT 29824": 1_644.87,
      "CPT 27792": 4_813.11,
      "CPT 26615": 1_644.87,
      "CPT 25607": 4_970.99,
      "CPT 25447": 1_644.87,
      "CPT 25545": 4_653,
      "CPT 24586": 9_087.81,
      "CPT 26356": 1_644.87,
      "CPT 24515": 8_818.21,
      "CPT 26608": 1_644.87,
      "CPT 27759": 8_846.34,
      "CPT 23615": 9_193.89,
      "CPT 27245": 4_831.57,
      "CPT 20985": 0,
    }
    const rows = getAllMedicareAscRates()
    expect(new Set(rows.map((r) => r.code))).toEqual(new Set(Object.keys(expected)))
    for (const r of rows) expect(r.medicareRate).toBe(expected[r.code])
    expect(rows).toHaveLength(23)
  })

  it("drops CPT 76497 and 29999, which have no ASC payment rate", () => {
    const codes = getAllMedicareAscRates().map((r) => r.code)
    expect(codes).not.toContain("CPT 76497")
    expect(codes).not.toContain("CPT 29999")
    expect(getMedicareAscRate("Pre-op Planning CT")).toBeUndefined()
    expect(getMedicareAscRate("Other Sports Med")).toBeUndefined()
  })

  it("packaged add-on (navigation) carries $0 separate payment with a note", () => {
    const nav = getMedicareAscRate("Computer Assisted Nav")
    expect(nav?.medicareRate).toBe(0)
    expect(nav?.note).toBeTruthy()
  })

  it("lookup is case/whitespace-insensitive (uploaded names vary)", () => {
    expect(getMedicareAscRate("total knee replacement")?.medicareRate).toBe(9_393.16)
    expect(getMedicareAscRate("  Rotator Cuff Repair ")?.medicareRate).toBe(3_695.53)
    expect(getMedicareAscRate("Not A Real Group")).toBeUndefined()
  })

  it("effective reimbursement = rate × % of Medicare (whole percent), rounded", () => {
    expect(effectiveReimbursementPerCase(9_450, DEFAULT_PERCENT_OF_MEDICARE)).toBe(
      11_340,
    )
    expect(effectiveReimbursementPerCase(9_641, 100)).toBe(9_641)
    expect(effectiveReimbursementPerCase(9_641, 0)).toBe(0)
  })

  it("every listed rate is a non-negative finite number", () => {
    for (const r of getAllMedicareAscRates()) {
      expect(Number.isFinite(r.medicareRate)).toBe(true)
      expect(r.medicareRate).toBeGreaterThanOrEqual(0)
    }
  })

  it("drops the mislabelled rows: shoulder CPT 29826 and the non-CPT products", () => {
    const rows = getAllMedicareAscRates()
    const codes = rows.map((r) => r.code)
    expect(codes).not.toContain("CPT 29826")
    expect(codes.some((c) => /HCPCS|J7324|J7325/.test(c))).toBe(false)
    const groups = rows.map((r) => r.group.toLowerCase())
    for (const removed of ["mini frag", "orthovisc", "synvisc", "series rt"]) {
      expect(groups.some((g) => g.includes(removed))).toBe(false)
    }
    for (const r of rows) expect(r.code).toMatch(/^CPT \d{5}$/)
  })

  it("names the built-in table by its CMS source", () => {
    expect(BUILT_IN_MEDICARE_TABLE_NAME).toBe("Built-in CMS CY2026 ASC rates")
    expect(BUILT_IN_MEDICARE_RATES_SOURCE_LABEL).toBe(
      "CMS CY2026 ASC national unadjusted rates (Addendum AA, January 2026)",
    )
  })

  it("flags built-in rates only when a built-in rate is in use and no manual rate is set", () => {
    const builtIn = createMedicareRateResolver()("Total Knee Replacement")
    expect(builtIn?.source).toBe("builtin")
    expect(usesBuiltInMedicareRates([builtIn])).toBe(true)
    expect(usesBuiltInMedicareRates([builtIn], 9000)).toBe(false)

    const uploaded = createMedicareRateResolver({
      uploaded: [{ group: "Total Knee Replacement", code: "CPT 27447", medicareRate: 9100 }],
    })("Total Knee Replacement")
    expect(uploaded?.source).toBe("uploaded")
    expect(usesBuiltInMedicareRates([uploaded, undefined])).toBe(false)
  })

  it("keeps every selected case affected and prices incremental cases at the rated blend only", () => {
    const resolve = createMedicareRateResolver()
    const lines = [
      { group: "Total Knee Replacement", volume: 100, rate: resolve("Total Knee Replacement") },
      { group: "Shoulder", volume: 50, rate: resolve("Shoulder") },
    ]
    expect(lines[1]!.rate).toBeUndefined()
    const split = splitMedicareVolume(lines)
    expect(split).toMatchObject({
      blendedRate: 9_393.16,
      totalVolume: 150,
      ratedVolume: 100,
      unratedVolume: 50,
      unratedGroups: ["Shoulder"],
    })
    expect(medicareRateMissing(split)).toBe(false)
    expect(medicarePricedCaseInputs(split, 11_340)).toEqual({
      affectedCases: 150,
      caseReimbursement: 11_340,
    })
    expect(medicareRateCoverageLabel(split)).toBe("Rate blend covers 100 of 150 selected cases")
  })

  it("an only-selected unrated group has no verdict: the rate is missing and never falls back", () => {
    const split = splitMedicareVolume([{ group: "Shoulder", volume: 80, rate: undefined }])
    expect(split.ratedVolume).toBe(0)
    expect(medicareRateMissing(split)).toBe(true)
    expect(medicarePricedCaseInputs(split, 0)).toEqual({
      affectedCases: 80,
      caseReimbursement: undefined,
    })
    expect(medicareRateCoverageLabel(split)).toBeNull()
    expect(MEDICARE_RATE_NEEDED_TITLE).toMatch(/enter a Medicare rate/)
  })

  it("a manual rate prices every selected case; a manual $0 is still missing", () => {
    const lines = [
      { group: "Shoulder", volume: 80, rate: undefined },
      { group: "Total Knee Replacement", volume: 20, rate: undefined },
    ]
    const split = splitMedicareVolume(lines, 4_000)
    expect(split).toEqual({
      blendedRate: 4_000,
      totalVolume: 100,
      ratedVolume: 100,
      unratedVolume: 0,
      unratedGroups: [],
    })
    expect(medicareRateCoverageLabel(split)).toBeNull()
    expect(medicareRateMissing(splitMedicareVolume(lines, 0))).toBe(true)
    expect(medicareRateMissing(splitMedicareVolume([]))).toBe(false)
  })

  it("keeps a label-only override on a group with no default rate visible as 'no default rate'", () => {
    const sources = {
      overrides: [
        { group: "Shoulder", label: "Shoulder scope", code: "CPT 29826", medicareRate: 0, rateEntered: false },
      ],
    }
    const row = listEffectiveMedicareRates(sources).find((r) => r.group === "Shoulder")
    expect(row).toMatchObject({ label: "Shoulder scope", medicareRate: 0, source: "none" })
    expect(NO_DEFAULT_MEDICARE_RATE_LABEL).toBe("No default rate")
    expect(usesBuiltInMedicareRates([row])).toBe(false)
  })
})
