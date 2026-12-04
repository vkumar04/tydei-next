import { describe, it, expect } from "vitest"
import {
  buildCptRateSchedule,
  rateAsOf,
  resolveCaseReimbursement as resolveCase,
  type CaseForReimbursement,
  type CptRateSchedule,
} from "../cpt-rate-map"

const resolveCaseReimbursement = (...args: Parameters<typeof resolveCase>): number =>
  resolveCase(...args).amount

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
      { storedReimbursement: 9999, payorClass: "Anthem BCBS", payorContractId: null, primaryCptCode: "22552", procedureCptCodes: [] },
      schedule,
      new Date("2025-09-01"),
    )
    expect(r).toBe(9999)
  })

  it("uses the rate effective as of the case's surgery date", () => {
    const year1 = resolveCaseReimbursement(
      { storedReimbursement: 0, payorClass: "Anthem BCBS", payorContractId: null, primaryCptCode: "22552", procedureCptCodes: [] },
      schedule,
      new Date("2023-12-15"),
    )
    expect(year1).toBe(11164)

    const year3 = resolveCaseReimbursement(
      { storedReimbursement: 0, payorClass: "Anthem BCBS", payorContractId: null, primaryCptCode: "22552", procedureCptCodes: [] },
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
      { storedReimbursement: 0, payorClass: "Aetna PPO", payorContractId: null, primaryCptCode: "100", procedureCptCodes: ["200"] },
      s,
      new Date("2023-09-01"),
    )
    expect(r).toBe(800)
  })


  it("a stored reimbursement wins even for a self-pay case, and an unstored self-pay case prices from the pool", () => {
    expect(
      resolveCaseReimbursement(
        { storedReimbursement: 4200, payorClass: "Self-Pay", payorContractId: null, primaryCptCode: "22552", procedureCptCodes: [] },
        schedule,
        new Date("2025-09-01"),
      ),
    ).toBe(4200)
    expect(
      resolveCaseReimbursement(
        { storedReimbursement: 0, payorClass: "Self-Pay", payorContractId: null, primaryCptCode: "22552", procedureCptCodes: [] },
        schedule,
        new Date("2025-09-01"),
      ),
    ).toBe(11844)
  })

  it("a case prices from every contract's rates, whatever its payor", () => {
    const pooled = buildCptRateSchedule([multiYearContract, seededContract])
    for (const [payorClass, code, iso, expected] of [
      ["Anthem BCBS", "22552", "2024-08-01", 11490],
      ["Commercial", "22552", "2025-09-01", 11844],
      ["Aetna PPO", "29827", "2024-01-01", 4500],
      ["Commercial", "29827", "2024-01-01", 4500],
      ["Anthem BCBS", "29827", "2024-01-01", 4500],
      ["Medicare", "22552", "2025-09-01", 11844],
    ] as const) {
      expect
        .soft(
          resolveCaseReimbursement(
            { storedReimbursement: 0, payorClass, payorContractId: null, primaryCptCode: code, procedureCptCodes: [] },
            pooled,
            new Date(iso),
          ),
          `${payorClass} ${code}`,
        )
        .toBe(expected)
    }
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
    payorContractId: null,
    primaryCptCode: "22552",
    procedureCptCodes: [],
  }
  const when = new Date("2024-03-01")

  it("exposes every contract it was built from, rated or not, and pools them all", () => {
    const s = buildCptRateSchedule([multiYearContract, aetnaNoRates])
    expect(s.contracts.map((c) => c.id)).toEqual([multiYearContract.id, "pc-aetna"])
    expect([...s.compatibleContractIds({ payorClass: "Aetna PPO", payorContractId: null })]).toEqual([
      multiYearContract.id,
      "pc-aetna",
    ])
  })

  it("the case's own payor having no rates does not stop another contract from pricing it", () => {
    const s = buildCptRateSchedule([multiYearContract, aetnaNoRates])
    expect(resolveCase(aetnaCase, s, when)).toEqual({
      amount: 11164,
      basis: "pooled",
      payorContractId: multiYearContract.id,
    })
  })

  it("a single-contract schedule prices every unlinked case from that contract's rates", () => {
    const alone = buildCptRateSchedule([multiYearContract])
    expect(resolveCaseReimbursement(aetnaCase, alone, when)).toBe(11164)
    const scoped = buildCptRateSchedule([multiYearContract], [multiYearContract, aetnaNoRates])
    expect(scoped.contracts).toHaveLength(2)
    expect(resolveCaseReimbursement(aetnaCase, scoped, when)).toBe(11164)
    expect(resolveCaseReimbursement({ ...aetnaCase, payorContractId: "pc-aetna" }, scoped, when)).toBe(0)
  })

  it("a copied schedule object resolves the same as the original", () => {
    const s = buildCptRateSchedule([multiYearContract, aetnaNoRates])
    expect(resolveCaseReimbursement(aetnaCase, { ...s }, when)).toBe(11164)
  })
})

describe("an explicit payor-contract link", () => {
  const anthem = {
    id: "pc-anthem",
    payorName: "Anthem Blue Cross",
    payorType: "commercial" as const,
    cptRates: [
      { cptCode: "22552", rate: 10000 },
      { cptCode: "29827", rate: 4000 },
    ],
  }
  const aetna = {
    id: "pc-aetna",
    payorName: "Aetna",
    payorType: "commercial" as const,
    cptRates: [{ cptCode: "22552", rate: 12000 }],
  }
  const humanaMa = {
    id: "pc-humana-ma",
    payorName: "Humana Gold Plus",
    payorType: "medicare_advantage" as const,
    cptRates: [{ cptCode: "22552", rate: 7000 }],
  }
  const schedule = buildCptRateSchedule([anthem, aetna, humanaMa])
  const when = new Date("2025-09-01")
  const price = (
    c: Partial<CaseForReimbursement>,
    s: CptRateSchedule = schedule,
  ) =>
    resolveCaseReimbursement(
      {
        storedReimbursement: 0,
        payorClass: null,
        payorContractId: null,
        primaryCptCode: "22552",
        procedureCptCodes: [],
        ...c,
      },
      s,
      when,
    )

  it("an unlinked case takes the highest pooled rate across contracts of every type", () => {
    expect(price({ payorClass: "Anthem BCBS" })).toBe(12000)
    expect(price({ payorClass: "Medicare" })).toBe(12000)
    expect(price({ payorClass: null })).toBe(12000)
  })

  it("a valid link restricts pricing to the linked contract, whatever payorClass says", () => {
    expect(price({ payorClass: "Aetna PPO", payorContractId: "pc-anthem" })).toBe(10000)
    expect(price({ payorClass: null, payorContractId: "pc-anthem" })).toBe(10000)
    expect(price({ payorClass: "Self-Pay", payorContractId: "pc-anthem" })).toBe(10000)
    expect(price({ payorClass: "Commercial", payorContractId: "pc-humana-ma" })).toBe(7000)
  })

  it("a linked contract with no rate for the CPT prices $0 with no fallback to the pool", () => {
    expect(price({ payorClass: "Anthem BCBS", primaryCptCode: "29827" })).toBe(4000)
    expect(
      price({ payorClass: "Anthem BCBS", primaryCptCode: "29827", payorContractId: "pc-aetna" }),
    ).toBe(0)
    expect(
      price({
        payorClass: "Anthem BCBS",
        primaryCptCode: "29827",
        procedureCptCodes: ["29827"],
        payorContractId: "pc-aetna",
      }),
    ).toBe(0)
  })

  it("a stored reimbursement still wins over the link", () => {
    expect(price({ storedReimbursement: 4200, payorContractId: "pc-aetna" })).toBe(4200)
  })

  it("a link to a contract outside the facility list is ignored and the case prices from the pool", () => {
    expect(price({ payorClass: "Anthem BCBS", payorContractId: "pc-other-facility" })).toBe(12000)
    expect(price({ payorClass: null, payorContractId: "pc-deleted" })).toBe(12000)
  })

  it("a null or empty link resolves exactly as no link", () => {
    for (const payorClass of ["Anthem BCBS", "Aetna PPO", "Commercial", "Medicare", "Self-Pay", null]) {
      const expected = [...schedule.compatibleContractIds({ payorClass, payorContractId: null })]
      expect
        .soft([...schedule.compatibleContractIds({ payorClass, payorContractId: "" })], `${payorClass}`)
        .toEqual(expected)
      expect
        .soft([...schedule.compatibleContractIds({ payorClass, payorContractId: undefined })], `${payorClass}`)
        .toEqual(expected)
    }
  })

  it("a link is valid against the facility list, not only the rated contracts", () => {
    const anthemOnly = buildCptRateSchedule([anthem], [anthem, aetna, humanaMa])
    expect(price({ payorClass: "Anthem BCBS" }, anthemOnly)).toBe(10000)
    expect(price({ payorClass: "Anthem BCBS", payorContractId: "pc-aetna" }, anthemOnly)).toBe(0)
    expect(price({ payorClass: "Aetna PPO", payorContractId: "pc-anthem" }, anthemOnly)).toBe(10000)
  })

  it("the linked contract's own term still applies", () => {
    const expired = buildCptRateSchedule([
      { ...anthem, effectiveDate: "2023-01-01", expirationDate: "2024-12-31" },
      aetna,
    ])
    expect(price({ payorClass: "Commercial", payorContractId: "pc-anthem" }, expired)).toBe(0)
    expect(price({ payorClass: "Commercial" }, expired)).toBe(12000)
  })
})

describe("the pre-Dec-1 pricing rule", () => {
  const when = new Date("2025-06-01")
  const caseFor = (c: Partial<CaseForReimbursement>): CaseForReimbursement => ({
    storedReimbursement: 0,
    payorClass: null,
    payorContractId: null,
    primaryCptCode: "X",
    procedureCptCodes: [],
    ...c,
  })

  it("a case whose payor has no contract of its own prices from the pool and names the winning contract", () => {
    const aetna = {
      id: "pc-aetna",
      payorName: "Aetna",
      payorType: "commercial" as const,
      cptRates: [{ cptCode: "X", rate: 1000 }],
    }
    const humana = {
      id: "pc-humana",
      payorName: "Humana Gold Plus",
      payorType: "medicare_advantage" as const,
      cptRates: [{ cptCode: "X", rate: 700 }],
    }
    const schedule = buildCptRateSchedule([aetna, humana])
    for (const payorClass of ["Cigna", "Commercial", "Medicare Advantage", "Blue Shield of California", "Self-Pay"]) {
      expect.soft(resolveCase(caseFor({ payorClass }), schedule, when), payorClass).toEqual({
        amount: 1000,
        basis: "pooled",
        payorContractId: "pc-aetna",
      })
    }
  })

  it("a case with no payorClass is priced", () => {
    const schedule = buildCptRateSchedule([
      { id: "pc-a", payorName: "Aetna", payorType: "commercial", cptRates: [{ cptCode: "X", rate: 500 }] },
    ])
    expect(resolveCase(caseFor({ payorClass: null }), schedule, when)).toEqual({
      amount: 500,
      basis: "pooled",
      payorContractId: "pc-a",
    })
    expect(resolveCase(caseFor({ payorClass: "" }), schedule, when).amount).toBe(500)
  })

  it("contracts of different types pool: the latest dated rate on the surgery date wins", () => {
    const commercial = {
      id: "pc-com",
      payorName: "Aetna",
      payorType: "commercial" as const,
      cptRates: [{ cptCode: "X", rate: 1000, effectiveDate: "2024-01-01" }],
    }
    const medicaid = {
      id: "pc-mcd",
      payorName: "Molina Healthcare",
      payorType: "medicaid_managed" as const,
      cptRates: [{ cptCode: "X", rate: 600, effectiveDate: "2025-01-01" }],
    }
    const s = buildCptRateSchedule([commercial, medicaid])
    expect(resolveCase(caseFor({ payorClass: "Aetna PPO" }), s, when)).toEqual({
      amount: 600,
      basis: "pooled",
      payorContractId: "pc-mcd",
    })
    expect(resolveCase(caseFor({ payorClass: "Aetna PPO" }), s, new Date("2024-06-01")).payorContractId).toBe("pc-com")
  })

  it("multiple CPTs pay the highest single CPT, and a rule stored on the contract does not change it", () => {
    const rates = [
      { cptCode: "27447", rate: 10000 },
      { cptCode: "29881", rate: 4000 },
      { cptCode: "29826", rate: 2000 },
    ]
    const plain = { id: "pc-aetna", payorName: "Aetna", payorType: "commercial" as const, cptRates: rates }
    const withRule = {
      ...plain,
      multiProcedureRule: { primaryPercent: 100, secondaryPercent: 50, additionalPercent: 25 },
    }
    const c = caseFor({
      payorClass: "Aetna PPO",
      primaryCptCode: "29881",
      procedureCptCodes: ["29881", "27447", "29826"],
    })
    expect(resolveCaseReimbursement(c, buildCptRateSchedule([plain]), when)).toBe(10000)
    expect(resolveCaseReimbursement(c, buildCptRateSchedule([withRule]), when)).toBe(10000)
    expect(
      resolveCaseReimbursement(
        { ...c, primaryCptCode: "29826", procedureCptCodes: ["UNRATED"] },
        buildCptRateSchedule([withRule]),
        when,
      ),
    ).toBe(2000)
  })

  it("a renewal and its predecessor compete through their rate dates, not their terms", () => {
    const original = {
      id: "pc-old",
      payorName: "Aetna",
      payorType: "commercial" as const,
      effectiveDate: "2024-01-01",
      cptRates: [{ cptCode: "X", rate: 1000, effectiveDate: "2025-03-01" }],
    }
    const renewal = {
      id: "pc-new",
      payorName: "Aetna Health",
      payorType: "commercial" as const,
      effectiveDate: "2025-01-01",
      cptRates: [{ cptCode: "X", rate: 900, effectiveDate: "2025-01-01" }],
    }
    const schedule = buildCptRateSchedule([original, renewal])
    const c = caseFor({ payorClass: "Aetna PPO" })
    expect(resolveCase(c, schedule, when)).toEqual({
      amount: 1000,
      basis: "pooled",
      payorContractId: "pc-old",
    })
    expect(resolveCase(c, schedule, new Date("2025-02-01")).payorContractId).toBe("pc-new")
    expect(resolveCaseReimbursement(c, schedule, new Date("2025-02-01"))).toBe(900)
  })

  it("a dated rate beats an undated one, whichever is higher and whatever the order", () => {
    const dated = {
      id: "pc-dated",
      payorName: "Aetna",
      payorType: "commercial" as const,
      cptRates: [{ cptCode: "X", rate: 800, effectiveDate: "2024-01-01" }],
    }
    const undated = {
      id: "pc-undated",
      payorName: "Cigna",
      payorType: "commercial" as const,
      cptRates: [{ cptCode: "X", rate: 2000 }],
    }
    const c = caseFor({ payorClass: "Aetna PPO" })
    expect(resolveCaseReimbursement(c, buildCptRateSchedule([dated, undated]), when)).toBe(800)
    expect(resolveCaseReimbursement(c, buildCptRateSchedule([undated, dated]), when)).toBe(800)
  })

  it("two rates effective on the same date take the higher one, whatever the order", () => {
    const a = {
      id: "pc-a",
      payorName: "Aetna",
      payorType: "commercial" as const,
      cptRates: [{ cptCode: "X", rate: 700, effectiveDate: "2025-01-01" }],
    }
    const b = { ...a, id: "pc-b", payorName: "Cigna", cptRates: [{ cptCode: "X", rate: 900, effectiveDate: "2025-01-01" }] }
    const c = caseFor({ payorClass: "Aetna PPO" })
    expect(resolveCase(c, buildCptRateSchedule([a, b]), when).payorContractId).toBe("pc-b")
    expect(resolveCase(c, buildCptRateSchedule([b, a]), when).payorContractId).toBe("pc-b")
  })
})

describe("reimbursement basis", () => {
  const anthem = {
    id: "pc-anthem",
    payorName: "Anthem Blue Cross",
    payorType: "commercial" as const,
    cptRates: [{ cptCode: "X", rate: 1000 }],
  }
  const aetna = {
    id: "pc-aetna",
    payorName: "Aetna",
    payorType: "commercial" as const,
    cptRates: [{ cptCode: "X", rate: 800 }],
  }
  const schedule = buildCptRateSchedule([anthem, aetna])
  const resolve = (c: Partial<CaseForReimbursement>, s: CptRateSchedule = schedule) =>
    resolveCase(
      {
        storedReimbursement: 0,
        payorClass: null,
        payorContractId: null,
        primaryCptCode: "X",
        procedureCptCodes: [],
        ...c,
      },
      s,
      new Date("2025-06-01"),
      new Date("2025-06-15"),
    )
  const none = { amount: 0, basis: "none", payorContractId: null }

  it("a stored reimbursement is the stored basis with no contract", () => {
    expect(resolve({ storedReimbursement: 4321, payorClass: "Cigna" })).toEqual({
      amount: 4321,
      basis: "stored",
      payorContractId: null,
    })
  })

  it("a valid link is the linked basis and names the linked contract", () => {
    expect(resolve({ payorClass: "Anthem BCBS", payorContractId: "pc-aetna" })).toEqual({
      amount: 800,
      basis: "linked",
      payorContractId: "pc-aetna",
    })
  })

  it("an unlinked case is the pooled basis and names the contract whose rate won", () => {
    for (const payorClass of ["Aetna PPO", "Cigna", "Medicare", null]) {
      expect.soft(resolve({ payorClass }), `${payorClass}`).toEqual({
        amount: 1000,
        basis: "pooled",
        payorContractId: "pc-anthem",
      })
    }
  })

  it("an unpriced case has no basis and no contract, whatever the selection was", () => {
    expect(resolve({ payorClass: "Cigna", primaryCptCode: "UNRATED" })).toEqual(none)
    expect(resolve({ payorClass: "Aetna", payorContractId: "pc-aetna", primaryCptCode: "UNRATED" })).toEqual(none)
    expect(resolve({ payorClass: "Aetna" }, buildCptRateSchedule([]))).toEqual(none)
  })

  it("a link to a contract outside the facility list is ignored and the case is pooled", () => {
    expect(resolve({ payorClass: "Aetna", payorContractId: "pc-gone" }).basis).toBe("pooled")
  })

  it("the basis is the selection the schedule made, on the single-contract schedule too", () => {
    const single = buildCptRateSchedule([anthem], [anthem, aetna])
    const c = {
      storedReimbursement: 0,
      payorClass: "Aetna PPO",
      payorContractId: null,
      primaryCptCode: "X",
      procedureCptCodes: [],
    }
    expect(single.contractSelection(c).basis).toBe("pooled")
    expect(resolveCase(c, single, new Date("2025-06-01"))).toEqual({
      amount: 1000,
      basis: "pooled",
      payorContractId: "pc-anthem",
    })
    expect(single.contractSelection({ ...c, payorContractId: "pc-aetna" }).basis).toBe("linked")
    expect([...schedule.compatibleContractIds(c)].sort()).toEqual(
      [...schedule.contractSelection(c).ids].sort(),
    )
  })

  it("equal amounts from two contracts name the same contract whatever the order", () => {
    const tie = { ...anthem, id: "pc-anthem-2" }
    const c = {
      storedReimbursement: 0,
      payorClass: "Anthem BCBS",
      payorContractId: null,
      primaryCptCode: "X",
      procedureCptCodes: [],
    }
    const when = new Date("2025-06-01")
    expect(resolveCase(c, buildCptRateSchedule([anthem, tie]), when).payorContractId).toBe("pc-anthem")
    expect(resolveCase(c, buildCptRateSchedule([tie, anthem]), when).payorContractId).toBe("pc-anthem")
  })
})
