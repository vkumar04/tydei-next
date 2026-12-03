import { describe, it, expect } from "vitest"
import {
  buildCptRateSchedule,
  rateAsOf,
  resolveCaseReimbursement,
} from "../cpt-rate-map"

const multiYearContract = {
  id: "pc-multi",
  payorName: "Anthem Blue Cross",
  payorType: "commercial" as const,
  cptRates: [
    { cptCode: "22552", rate: 11164, effectiveDate: "2023-06-01" },
    { cptCode: "22552", rate: 11490, effectiveDate: "2024-06-01" },
    { cptCode: "22552", rate: 11844, effectiveDate: "2025-06-01" },
  ],
}

const seededContract = {
  id: "pc-seed",
  payorName: "Aetna",
  payorType: "commercial" as const,
  cptRates: [
    { cpt: "29827", rate: 4200, description: "Arthroscopy" },
    { cpt: "29827", rate: 4500 },
  ],
}

describe("buildCptRateSchedule", () => {
  it("groups rates by CPT, sorted ascending by effective date", () => {
    const s = buildCptRateSchedule([multiYearContract])
    const buckets = s.rates.get("22552")!
    expect(buckets.map((b) => b.rate)).toEqual([11164, 11490, 11844])
    expect(buckets[0]!.effectiveFrom).toBeInstanceOf(Date)
  })

  it("stamps each bucket with its contract's id, payor name and payor type", () => {
    const [bucket] = buildCptRateSchedule([multiYearContract]).rates.get("22552")!
    expect(bucket).toMatchObject({
      payorContractId: "pc-multi",
      payorName: "Anthem Blue Cross",
      payorType: "commercial",
    })
  })

  it("tolerates both {cpt} and {cptCode} and effectiveFrom alias", () => {
    const s = buildCptRateSchedule([
      {
        id: "pc-10",
        payorName: "Aetna",
        payorType: "commercial",
        cptRates: [{ cpt: "10", rate: 5, effectiveFrom: "2024-01-01" }],
      },
    ])
    expect(s.rates.get("10")![0]!.rate).toBe(5)
    expect(s.rates.get("10")![0]!.effectiveFrom).toBeInstanceOf(Date)
  })
})

describe("rateAsOf — date-aware selection", () => {
  const buckets = buildCptRateSchedule([multiYearContract]).rates.get("22552")!

  it("picks the Year-1 rate for a Year-1 case", () => {
    expect(rateAsOf(buckets, new Date("2024-03-01"))).toBe(11164)
  })
  it("picks the Year-2 rate for a Year-2 case", () => {
    expect(rateAsOf(buckets, new Date("2024-08-01"))).toBe(11490)
  })
  it("picks the Year-3 rate for a Year-3 case", () => {
    expect(rateAsOf(buckets, new Date("2025-09-01"))).toBe(11844)
  })
  it("falls back to the earliest rate for a case before all windows", () => {
    expect(rateAsOf(buckets, new Date("2022-01-01"))).toBe(11164)
  })
  it("uses the earliest (conservative) rate when the case date is unknown", () => {
    expect(rateAsOf(buckets, null)).toBe(11164)
  })

  it("keeps legacy highest-wins for undated rates regardless of date", () => {
    const undated = buildCptRateSchedule([seededContract]).rates.get("29827")!
    expect(rateAsOf(undated, new Date("2024-01-01"))).toBe(4500)
    expect(rateAsOf(undated, null)).toBe(4500)
  })

  it("returns undefined for an unknown CPT", () => {
    expect(rateAsOf(undefined, new Date())).toBeUndefined()
  })
})

describe("resolveCaseReimbursement", () => {
  const schedule = buildCptRateSchedule([multiYearContract])

  it("short-circuits to the stored reimbursement when set", () => {
    const r = resolveCaseReimbursement(
      { storedReimbursement: 9999, payorClass: "Commercial", primaryCptCode: "22552", procedureCptCodes: [] },
      schedule,
      new Date("2025-09-01"),
    )
    expect(r).toBe(9999)
  })

  it("uses the rate effective as of the case's surgery date", () => {
    const year1 = resolveCaseReimbursement(
      { storedReimbursement: 0, payorClass: "Commercial", primaryCptCode: "22552", procedureCptCodes: [] },
      schedule,
      new Date("2023-12-15"),
    )
    expect(year1).toBe(11164)

    const year3 = resolveCaseReimbursement(
      { storedReimbursement: 0, payorClass: "Commercial", primaryCptCode: "22552", procedureCptCodes: [] },
      schedule,
      new Date("2025-12-15"),
    )
    expect(year3).toBe(11844)
  })

  it("takes the best matching CPT across primary + procedure codes", () => {
    const s = buildCptRateSchedule([
      {
        id: "pc-100",
        payorName: "Aetna",
        payorType: "commercial",
        cptRates: [
          { cptCode: "100", rate: 500, effectiveDate: "2023-06-01" },
          { cptCode: "200", rate: 800, effectiveDate: "2023-06-01" },
        ],
      },
    ])
    const r = resolveCaseReimbursement(
      { storedReimbursement: 0, payorClass: "Commercial", primaryCptCode: "100", procedureCptCodes: ["200"] },
      s,
      new Date("2023-09-01"),
    )
    expect(r).toBe(800)
  })

  it("a stored reimbursement wins even for a self-pay case", () => {
    expect(
      resolveCaseReimbursement(
        { storedReimbursement: 4200, payorClass: "Self-Pay", primaryCptCode: "22552", procedureCptCodes: [] },
        schedule,
        new Date("2025-09-01"),
      ),
    ).toBe(4200)
    expect(
      resolveCaseReimbursement(
        { storedReimbursement: 0, payorClass: "Self-Pay", primaryCptCode: "22552", procedureCptCodes: [] },
        schedule,
        new Date("2025-09-01"),
      ),
    ).toBe(0)
  })

  it("regression: a compatible case prices exactly as the pooled schedule did", () => {
    const pooled = buildCptRateSchedule([multiYearContract, seededContract])
    for (const [payorClass, code, iso, expected] of [
      ["Anthem BCBS", "22552", "2024-08-01", 11490],
      ["Commercial", "22552", "2025-09-01", 11844],
      ["Aetna PPO", "29827", "2024-01-01", 4500],
      ["Commercial", "29827", "2024-01-01", 4500],
    ] as const) {
      expect(
        resolveCaseReimbursement(
          { storedReimbursement: 0, payorClass, primaryCptCode: code, procedureCptCodes: [] },
          pooled,
          new Date(iso),
        ),
        `${payorClass} ${code}`,
      ).toBe(expected)
    }
  })

  it("a Medicare case gets no commercial contract rate", () => {
    expect(
      resolveCaseReimbursement(
        { storedReimbursement: 0, payorClass: "Medicare", primaryCptCode: "22552", procedureCptCodes: [] },
        schedule,
        new Date("2025-09-01"),
      ),
    ).toBe(0)
  })
})

describe("the schedule carries its facility contract list explicitly", () => {
  const aetnaNoRates = {
    id: "pc-aetna",
    payorName: "Aetna",
    payorType: "commercial" as const,
    cptRates: [],
  }
  const aetnaCase = {
    storedReimbursement: 0,
    payorClass: "Aetna PPO",
    primaryCptCode: "22552",
    procedureCptCodes: [],
  }
  const when = new Date("2024-03-01")

  it("exposes every contract it was built from, rated or not", () => {
    const s = buildCptRateSchedule([multiYearContract, aetnaNoRates])
    expect(s.contracts.map((c) => c.id)).toEqual([multiYearContract.id, "pc-aetna"])
    expect([...s.compatibleContractIds("Aetna PPO")]).toEqual(["pc-aetna"])
  })

  it("a contract with no rates still narrows the case away from the pool", () => {
    const s = buildCptRateSchedule([multiYearContract, aetnaNoRates])
    expect(resolveCaseReimbursement(aetnaCase, s, when)).toBe(0)
  })

  it("a single-contract schedule narrows against the facility list passed in", () => {
    const alone = buildCptRateSchedule([multiYearContract])
    expect(resolveCaseReimbursement(aetnaCase, alone, when)).toBe(11164)
    const scoped = buildCptRateSchedule(
      [multiYearContract],
      [multiYearContract, aetnaNoRates],
    )
    expect(scoped.contracts).toHaveLength(2)
    expect(resolveCaseReimbursement(aetnaCase, scoped, when)).toBe(0)
  })

  it("a copied schedule object resolves the same as the original", () => {
    const s = buildCptRateSchedule([multiYearContract, aetnaNoRates])
    expect(resolveCaseReimbursement(aetnaCase, { ...s }, when)).toBe(0)
  })
})
