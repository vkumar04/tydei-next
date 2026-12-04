import { describe, it, expect } from "vitest"
import {
  getMedicareAscRate,
  getAllMedicareAscRates,
  effectiveReimbursementPerCase,
  createMedicareRateResolver,
  usesIllustrativeMedicareRates,
  DEFAULT_PERCENT_OF_MEDICARE,
  ILLUSTRATIVE_MEDICARE_RATES_LABEL,
  BUILT_IN_MEDICARE_TABLE_NAME,
} from "../medicare-asc-rates"

describe("medicare-asc-rates", () => {
  it("anchors: total knee CPT 27447 $9,450 / total hip CPT 27130 $9,641 (CY2025)", () => {
    expect(getMedicareAscRate("Total Knee Replacement")).toMatchObject({
      code: "CPT 27447",
      medicareRate: 9_450,
    })
    expect(getMedicareAscRate("Total Hip Replacement")).toMatchObject({
      code: "CPT 27130",
      medicareRate: 9_641,
    })
  })

  it("packaged add-on (navigation) carries $0 separate payment with a note", () => {
    const nav = getMedicareAscRate("Computer Assisted Nav")
    expect(nav?.medicareRate).toBe(0)
    expect(nav?.note).toBeTruthy()
  })

  it("lookup is case/whitespace-insensitive (uploaded names vary)", () => {
    expect(getMedicareAscRate("total knee replacement")?.medicareRate).toBe(9_450)
    expect(getMedicareAscRate("  Rotator Cuff Repair ")?.medicareRate).toBe(5_650)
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

  it("names the built-in table as illustrative, not CMS published", () => {
    expect(BUILT_IN_MEDICARE_TABLE_NAME).toBe("Built-in illustrative defaults")
    expect(ILLUSTRATIVE_MEDICARE_RATES_LABEL).toMatch(/not CMS published/)
  })

  it("flags illustrative rates only when a built-in rate is in use and no manual rate is set", () => {
    const builtIn = createMedicareRateResolver()("Total Knee Replacement")
    expect(builtIn?.source).toBe("estimate")
    expect(usesIllustrativeMedicareRates([builtIn])).toBe(true)
    expect(usesIllustrativeMedicareRates([builtIn], 9000)).toBe(false)

    const uploaded = createMedicareRateResolver({
      uploaded: [{ group: "Total Knee Replacement", code: "CPT 27447", medicareRate: 9100 }],
    })("Total Knee Replacement")
    expect(uploaded?.source).toBe("uploaded")
    expect(usesIllustrativeMedicareRates([uploaded, undefined])).toBe(false)
  })
})
