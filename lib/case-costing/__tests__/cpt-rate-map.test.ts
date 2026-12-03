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
      { storedReimbursement: 9999, payorClass: "Commercial", payorContractId: null, primaryCptCode: "22552", procedureCptCodes: [] },
      schedule,
      new Date("2025-09-01"),
    )
    expect(r).toBe(9999)
  })

  it("uses the rate effective as of the case's surgery date", () => {
    const year1 = resolveCaseReimbursement(
      { storedReimbursement: 0, payorClass: "Commercial", payorContractId: null, primaryCptCode: "22552", procedureCptCodes: [] },
      schedule,
      new Date("2023-12-15"),
    )
    expect(year1).toBe(11164)

    const year3 = resolveCaseReimbursement(
      { storedReimbursement: 0, payorClass: "Commercial", payorContractId: null, primaryCptCode: "22552", procedureCptCodes: [] },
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
      { storedReimbursement: 0, payorClass: "Commercial", payorContractId: null, primaryCptCode: "100", procedureCptCodes: ["200"] },
      s,
      new Date("2023-09-01"),
    )
    expect(r).toBe(800)
  })

  it("a stored reimbursement wins even for a self-pay case", () => {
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
          { storedReimbursement: 0, payorClass, payorContractId: null, primaryCptCode: code, procedureCptCodes: [] },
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
        { storedReimbursement: 0, payorClass: "Medicare", payorContractId: null, primaryCptCode: "22552", procedureCptCodes: [] },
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
    payorContractId: null,
    primaryCptCode: "22552",
    procedureCptCodes: [],
  }
  const when = new Date("2024-03-01")

  it("exposes every contract it was built from, rated or not", () => {
    const s = buildCptRateSchedule([multiYearContract, aetnaNoRates])
    expect(s.contracts.map((c) => c.id)).toEqual([multiYearContract.id, "pc-aetna"])
    expect([...s.compatibleContractIds({ payorClass: "Aetna PPO", payorContractId: null })]).toEqual(["pc-aetna"])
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

  it("prices from the linked contract even when payorClass names another payor", () => {
    expect(price({ payorClass: "Anthem BCBS" })).toBe(10000)
    expect(price({ payorClass: "Anthem BCBS", payorContractId: "pc-aetna" })).toBe(12000)
  })

  it("prices a case whose payorClass the heuristic cannot place", () => {
    expect(price({ payorClass: null })).toBe(0)
    expect(price({ payorClass: null, payorContractId: "pc-anthem" })).toBe(10000)
    expect(price({ payorClass: "Self-Pay", payorContractId: "pc-anthem" })).toBe(10000)
    expect(price({ payorClass: "Medicare", payorContractId: "pc-humana-ma" })).toBe(7000)
  })

  it("stops pooling: a generic commercial case takes only the linked contract's rate", () => {
    expect(price({ payorClass: "Commercial" })).toBe(12000)
    expect(price({ payorClass: "Commercial", payorContractId: "pc-anthem" })).toBe(10000)
  })

  it("a linked contract with no rate for the CPT prices $0 with no fallback to the pool", () => {
    expect(price({ payorClass: "Commercial", primaryCptCode: "29827" })).toBe(4000)
    expect(
      price({ payorClass: "Commercial", primaryCptCode: "29827", payorContractId: "pc-aetna" }),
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

  it("a link to a contract outside the facility list falls back to the payorClass heuristic", () => {
    expect(price({ payorClass: "Anthem BCBS", payorContractId: "pc-other-facility" })).toBe(10000)
    expect(price({ payorClass: "Medicare", payorContractId: "pc-other-facility" })).toBe(0)
    expect(price({ payorClass: null, payorContractId: "pc-deleted" })).toBe(0)
  })

  it("a null or empty link resolves exactly as the payorClass heuristic", () => {
    for (const payorClass of ["Anthem BCBS", "Aetna PPO", "Commercial", "Medicare", "Self-Pay", null]) {
      const expected = [
        ...schedule.compatibleContractIds({ payorClass, payorContractId: null }),
      ]
      expect(
        [...schedule.compatibleContractIds({ payorClass, payorContractId: "" })],
        `${payorClass}`,
      ).toEqual(expected)
      expect(
        [...schedule.compatibleContractIds({ payorClass, payorContractId: undefined })],
        `${payorClass}`,
      ).toEqual(expected)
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
  })
})

describe("multiple-procedure pricing", () => {
  const RULE = { primaryPercent: 100, secondaryPercent: 50, additionalPercent: null }
  const rates = [
    { cptCode: "27447", rate: 10000 },
    { cptCode: "29881", rate: 4000 },
    { cptCode: "29826", rate: 2000 },
    { cptCode: "C9290", rate: 451 },
  ]
  const aetna = (multiProcedureRule: unknown) => ({
    id: "pc-aetna",
    payorName: "Aetna",
    payorType: "commercial" as const,
    cptRates: rates,
    multiProcedureRule,
  })
  const when = new Date("2025-09-01")
  const price = (
    multiProcedureRule: unknown,
    c: Partial<CaseForReimbursement>,
    extra: Parameters<typeof buildCptRateSchedule>[0] = [],
  ) =>
    resolveCaseReimbursement(
      {
        storedReimbursement: 0,
        payorClass: "Aetna PPO",
        payorContractId: null,
        primaryCptCode: "29881",
        procedureCptCodes: ["29881", "27447"],
        ...c,
      },
      buildCptRateSchedule([aetna(multiProcedureRule), ...extra]),
      when,
    )

  it.each([
    ["the column default {}", {}],
    ["null", null],
    ["undefined", undefined],
    ["an unreadable rule", { secondaryPercent: 900 }],
  ])("with %s a case is paid its single highest rate, as before", (_label, raw) => {
    expect(price(raw, {})).toBe(10000)
    expect(price(raw, { procedureCptCodes: ["29881", "27447", "29826", "C9290"] })).toBe(10000)
  })

  it("with a rule the rated procedures are ranked by rate, whichever one is the primary CPT", () => {
    expect(price(RULE, {})).toBe(12000)
    expect(price(RULE, { primaryCptCode: "27447", procedureCptCodes: ["29881"] })).toBe(12000)
  })

  it("pays the third and later procedures at the additional percent, or the secondary percent when unset", () => {
    const codes = ["29881", "27447", "29826", "C9290"]
    expect(price(RULE, { procedureCptCodes: codes })).toBe(10000 + 2000 + 1000 + 225.5)
    expect(
      price({ ...RULE, additionalPercent: 25 }, { procedureCptCodes: codes }),
    ).toBe(10000 + 2000 + 500 + 112.75)
  })

  it("reads both legacy stored shapes as the same 100/50 rule", () => {
    expect(price({ primary: 100, secondary: 50 }, {})).toBe(12000)
    expect(price({ reductionPercent: 50, appliesTo: "secondary" }, {})).toBe(12000)
  })

  it("counts a CPT once however many times the case lists it", () => {
    expect(
      price(RULE, {
        primaryCptCode: "27447",
        procedureCptCodes: ["27447", "27447", "29881", "29881", null],
      }),
    ).toBe(12000)
  })

  it("an unrated CPT takes no rank", () => {
    expect(price(RULE, { primaryCptCode: "99999", procedureCptCodes: ["99999", "29881"] })).toBe(4000)
    expect(price(RULE, { primaryCptCode: "99999", procedureCptCodes: ["99999"] })).toBe(0)
  })

  it("a stored reimbursement still wins over a rule", () => {
    expect(price(RULE, { storedReimbursement: 700 })).toBe(700)
  })

  it("uses each CPT's rate for the surgery date before ranking", () => {
    const dated = {
      id: "pc-dated",
      payorName: "Aetna",
      payorType: "commercial" as const,
      multiProcedureRule: RULE,
      cptRates: [
        { cptCode: "A", rate: 1000, effectiveDate: "2023-06-01" },
        { cptCode: "A", rate: 3000, effectiveDate: "2025-06-01" },
        { cptCode: "B", rate: 2000, effectiveDate: "2023-06-01" },
      ],
    }
    const s = buildCptRateSchedule([dated])
    const c = {
      storedReimbursement: 0,
      payorClass: "Aetna",
      payorContractId: null,
      primaryCptCode: "A",
      procedureCptCodes: ["B"],
    }
    expect(resolveCaseReimbursement(c, s, new Date("2024-01-01"))).toBe(2000 + 500)
    expect(resolveCaseReimbursement(c, s, new Date("2025-09-01"))).toBe(3000 + 1000)
  })

  it("evaluates each allowed contract on its own and takes the best one, never mixing two contracts' rates", () => {
    const other = {
      id: "pc-aetna-2",
      payorName: "Aetna",
      payorType: "commercial" as const,
      cptRates: [
        { cptCode: "27447", rate: 11500 },
        { cptCode: "29881", rate: 9000 },
      ],
    }
    expect(price(RULE, {}, [other])).toBe(12000)
    expect(price({}, {}, [other])).toBe(11500)
    expect(price(RULE, { procedureCptCodes: ["29881"] }, [other])).toBe(9000)
  })

  describe("two contracts for the same payor", () => {
    const contract = (
      id: string,
      payorName: string,
      cptRates: Array<{ cptCode: string; rate: number; effectiveDate?: string }>,
      multiProcedureRule: unknown = {},
    ) => ({ id, payorName, payorType: "commercial" as const, cptRates, multiProcedureRule })
    const priceWith = (
      contracts: Parameters<typeof buildCptRateSchedule>[0],
      iso: string | null,
      c: Partial<CaseForReimbursement> = {},
    ) =>
      resolveCaseReimbursement(
        {
          storedReimbursement: 0,
          payorClass: "Aetna PPO",
          payorContractId: null,
          primaryCptCode: "X",
          procedureCptCodes: ["X"],
          ...c,
        },
        buildCptRateSchedule(contracts),
        iso ? new Date(iso) : null,
        new Date("2025-06-15"),
      )

    it("groups contracts by payor type and the existing name matcher", () => {
      const s = buildCptRateSchedule([
        contract("a", "Aetna", []),
        contract("b", "Aetna Inc.", []),
        contract("c", "Anthem Blue Cross", []),
        { ...contract("d", "Aetna", []), payorType: "medicare_advantage" as const },
      ])
      expect(s.samePayor("a", "b")).toBe(true)
      expect(s.samePayor("b", "a")).toBe(true)
      expect(s.samePayor("a", "a")).toBe(true)
      expect(s.samePayor("c", "a")).toBe(false)
      expect(s.samePayor("d", "a")).toBe(false)
    })

    it("a falling-rate renewal: the newer dated rate wins once it is in effect, not the higher one", () => {
      const pair = [
        contract("old", "Aetna", [{ cptCode: "X", rate: 2000, effectiveDate: "2024-01-01" }]),
        contract("new", "Aetna Inc.", [{ cptCode: "X", rate: 1500, effectiveDate: "2025-01-01" }]),
      ]
      expect(priceWith(pair, "2025-06-01")).toBe(1500)
      expect(priceWith(pair, "2024-06-01")).toBe(2000)
      expect(priceWith([...pair].reverse(), "2025-06-01")).toBe(1500)
    })

    it("a rising-rate renewal: the newer dated rate wins once it is in effect", () => {
      const pair = [
        contract("old", "Aetna", [{ cptCode: "X", rate: 1500, effectiveDate: "2024-01-01" }]),
        contract("new", "Aetna", [{ cptCode: "X", rate: 2000, effectiveDate: "2025-01-01" }]),
      ]
      expect(priceWith(pair, "2025-06-01")).toBe(2000)
      expect(priceWith(pair, "2024-06-01")).toBe(1500)
    })

    it("the production-like pair: a dated schedule wins over an undated copy, whichever is higher", () => {
      const undated = (rate: number) => contract("undated", "Anthem Health Plans, Inc., dba Anthem Blue Cross and Blue Shield", [{ cptCode: "X", rate }])
      const dated = contract("dated", "Anthem Health Plans, Inc. dba Anthem Blue Cross and Blue Shield", [
        { cptCode: "X", rate: 425, effectiveDate: "2023-06-01" },
        { cptCode: "X", rate: 438, effectiveDate: "2024-06-01" },
        { cptCode: "X", rate: 451, effectiveDate: "2025-06-01" },
      ])
      const anthemCase = { payorClass: "Anthem BCBS" }
      expect(priceWith([undated(425), dated], "2025-09-01", anthemCase)).toBe(451)
      expect(priceWith([undated(425), dated], "2024-09-01", anthemCase)).toBe(438)
      expect(priceWith([undated(900), dated], "2025-09-01", anthemCase)).toBe(451)
    })

    it("falls back to the higher amount when dating cannot decide", () => {
      const bothUndated = [
        contract("a", "Aetna", [{ cptCode: "X", rate: 1500 }]),
        contract("b", "Aetna", [{ cptCode: "X", rate: 2000 }]),
      ]
      expect(priceWith(bothUndated, "2025-06-01")).toBe(2000)
      const sameDate = [
        contract("a", "Aetna", [{ cptCode: "X", rate: 1500, effectiveDate: "2025-01-01" }]),
        contract("b", "Aetna", [{ cptCode: "X", rate: 2000, effectiveDate: "2025-01-01" }]),
      ]
      expect(priceWith(sameDate, "2025-06-01")).toBe(2000)
      const notYetEffective = [
        contract("a", "Aetna", [{ cptCode: "X", rate: 1500, effectiveDate: "2026-01-01" }]),
        contract("b", "Aetna", [{ cptCode: "X", rate: 2000, effectiveDate: "2027-01-01" }]),
      ]
      expect(priceWith(notYetEffective, "2025-06-01")).toBe(2000)
      const dated = [
        contract("old", "Aetna", [{ cptCode: "X", rate: 2000, effectiveDate: "2024-01-01" }]),
        contract("new", "Aetna", [{ cptCode: "X", rate: 1500, effectiveDate: "2025-01-01" }]),
      ]
      expect(priceWith(dated, null)).toBe(2000)
    })

    it("a contract with no rate for the case never wins the tie-break", () => {
      const pair = [
        contract("old", "Aetna", [{ cptCode: "X", rate: 2000, effectiveDate: "2024-01-01" }]),
        contract("new", "Aetna", [{ cptCode: "Y", rate: 9000, effectiveDate: "2025-01-01" }]),
      ]
      expect(priceWith(pair, "2025-06-01")).toBe(2000)
    })

    it("different payors pooled by class still take the higher contract, dated or not", () => {
      const pool = [
        contract("aetna", "Aetna", [{ cptCode: "X", rate: 2000, effectiveDate: "2024-01-01" }]),
        contract("anthem", "Anthem Blue Cross", [{ cptCode: "X", rate: 1500, effectiveDate: "2025-01-01" }]),
      ]
      expect(priceWith(pool, "2025-06-01", { payorClass: "Commercial" })).toBe(2000)
    })

    it("a rule on only one of the pair applies when that contract is the one in effect", () => {
      const rule = { primaryPercent: 100, secondaryPercent: 50, additionalPercent: null }
      const rates = (effectiveDate: string) => [
        { cptCode: "X", rate: 1000, effectiveDate },
        { cptCode: "Y", rate: 400, effectiveDate },
      ]
      const two = { procedureCptCodes: ["X", "Y"] }
      const ruleOnNew = [
        contract("old", "Aetna", rates("2024-01-01")),
        contract("new", "Aetna", rates("2025-01-01"), rule),
      ]
      expect(priceWith(ruleOnNew, "2025-06-01", two)).toBe(1200)
      expect(priceWith(ruleOnNew, "2024-06-01", two)).toBe(1000)
      const ruleOnOld = [
        contract("old", "Aetna", rates("2024-01-01"), rule),
        contract("new", "Aetna", rates("2025-01-01")),
      ]
      expect(priceWith(ruleOnOld, "2025-06-01", two)).toBe(1000)
      expect(priceWith(ruleOnOld, "2024-06-01", two)).toBe(1200)
    })

    describe("an undated rate is dated by its contract's term start", () => {
      const termed = (
        id: string,
        effectiveDate: string | undefined,
        cptRates: Array<{ cptCode: string; rate: number; effectiveDate?: string }>,
      ) => ({ ...contract(id, "Aetna", cptRates), effectiveDate })

      it("a newer undated renewal is not beaten by an older dated contract", () => {
        const pair = [
          termed("old", "2023-01-01", [{ cptCode: "X", rate: 2000, effectiveDate: "2023-01-01" }]),
          termed("renewal", "2025-01-01", [{ cptCode: "X", rate: 1500 }]),
        ]
        expect(priceWith(pair, "2025-06-01")).toBe(1500)
        expect(priceWith([...pair].reverse(), "2025-06-01")).toBe(1500)
        expect(priceWith(pair, "2024-06-01")).toBe(2000)
      })

      it("an older undated contract still loses to a newer dated one", () => {
        const pair = [
          termed("old", "2023-01-01", [{ cptCode: "X", rate: 2000 }]),
          termed("new", "2025-01-01", [{ cptCode: "X", rate: 1500, effectiveDate: "2025-01-01" }]),
        ]
        expect(priceWith(pair, "2025-06-01")).toBe(1500)
      })

      it("an undated rate on a contract with no term start stays undated", () => {
        const pair = [
          termed("copy", undefined, [{ cptCode: "X", rate: 2000 }]),
          termed("dated", "2023-01-01", [{ cptCode: "X", rate: 1500, effectiveDate: "2024-01-01" }]),
        ]
        expect(priceWith(pair, "2025-06-01")).toBe(1500)
      })

      it("a rate dated before its contract's term start counts from the term start", () => {
        const pair = [
          termed("old", "2024-01-01", [{ cptCode: "X", rate: 2000, effectiveDate: "2024-06-01" }]),
          termed("renewal", "2025-01-01", [{ cptCode: "X", rate: 1500, effectiveDate: "2022-01-01" }]),
        ]
        expect(priceWith(pair, "2025-06-01")).toBe(1500)
      })

      it("two undated contracts with the same term start still take the higher amount", () => {
        const pair = [
          termed("a", "2025-01-01", [{ cptCode: "X", rate: 1500 }]),
          termed("b", "2025-01-01", [{ cptCode: "X", rate: 2000 }]),
        ]
        expect(priceWith(pair, "2025-06-01")).toBe(2000)
      })
    })

    describe("same-payor matching is pairwise, and a contract with a more current same-payor contract is always dropped", () => {
      const blue = (id: string, payorName: string, rate: number, effectiveDate?: string) =>
        contract(id, payorName, [{ cptCode: "X", rate, effectiveDate }])
      const texas = "Blue Cross Blue Shield of Texas"
      const ohio = "Blue Cross Blue Shield of Ohio"
      const generic = "Blue Cross Blue Shield"
      const pooled = { payorClass: "Commercial" }
      const orders = <T,>(items: T[]): T[][] => [
        items,
        [...items].reverse(),
        [items[1]!, items[0]!, ...items.slice(2)],
      ]

      it("the generic name matches each state plan, and the state plans do not match each other", () => {
        const s = buildCptRateSchedule([
          blue("tx", texas, 1),
          blue("generic", generic, 1),
          blue("oh", ohio, 1),
        ])
        expect(s.samePayor("tx", "generic")).toBe(true)
        expect(s.samePayor("generic", "oh")).toBe(true)
        expect(s.samePayor("tx", "oh")).toBe(false)
      })

      it("two state plans with no generic contract between them are different payors: the higher amount wins", () => {
        const pool = [blue("tx", texas, 1000, "2026-01-01"), blue("oh", ohio, 3000, "2024-01-01")]
        for (const order of orders(pool)) {
          expect(priceWith(order, "2026-06-01", pooled)).toBe(3000)
        }
      })

      it("adding a newer same-payor contract never brings a dropped one back", () => {
        const before = [blue("generic", generic, 1200, "2025-01-01"), blue("oh", ohio, 9000, "2024-01-01")]
        for (const order of orders(before)) {
          expect(priceWith(order, "2026-06-01", pooled)).toBe(1200)
        }
        const after = [...before, blue("tx", texas, 1000, "2026-01-01")]
        for (const order of orders(after)) {
          expect(priceWith(order, "2026-06-01", pooled)).toBe(1000)
        }
      })

      it("the generic contract is replaced by a newer contract it matches", () => {
        const pool = [blue("tx", texas, 1000, "2025-01-01"), blue("generic", generic, 5000, "2024-01-01")]
        expect(priceWith(pool, "2025-06-01", pooled)).toBe(1000)
      })

      it("the newest generic contract replaces both state plans it matches", () => {
        const pool = [
          blue("tx", texas, 4000, "2023-01-01"),
          blue("generic", generic, 1200, "2025-01-01"),
          blue("oh", ohio, 3000, "2024-01-01"),
        ]
        for (const order of orders(pool)) {
          expect(priceWith(order, "2025-06-01", pooled)).toBe(1200)
        }
      })

      it("the most current contract always stands, so a priced case is never left with nothing", () => {
        const pool = [
          blue("tx", texas, 10, "2026-01-01"),
          blue("generic", generic, 20, "2025-01-01"),
          blue("oh", ohio, 30, "2024-01-01"),
        ]
        expect(priceWith(pool, "2026-06-01", pooled)).toBe(10)
      })
    })

    describe("term start decides first, and rate dates only break a tie", () => {
      const termed = (
        id: string,
        effectiveDate: string | undefined,
        cptRates: Array<{ cptCode: string; rate: number; effectiveDate?: string }>,
      ) => ({ ...contract(id, "Aetna", cptRates), effectiveDate })
      const two = { procedureCptCodes: ["X", "Y"] }
      const onlyY = { primaryCptCode: "Y", procedureCptCodes: ["Y"] }
      const onlyX = { primaryCptCode: "X", procedureCptCodes: ["X"] }

      it("an evergreen contract amended in place loses to the renewal whichever CPTs the case carries", () => {
        const pair = [
          termed("evergreen", "2020-01-01", [
            { cptCode: "X", rate: 2000, effectiveDate: "2020-01-01" },
            { cptCode: "Y", rate: 900, effectiveDate: "2025-03-01" },
          ]),
          termed("renewal", "2023-01-01", [
            { cptCode: "X", rate: 1500, effectiveDate: "2023-01-01" },
            { cptCode: "Y", rate: 700, effectiveDate: "2023-01-01" },
          ]),
        ]
        expect(priceWith(pair, "2025-06-01", onlyX)).toBe(1500)
        expect(priceWith(pair, "2025-06-01", onlyY)).toBe(700)
        expect(priceWith(pair, "2025-06-01", two)).toBe(1500)
        expect(priceWith([...pair].reverse(), "2025-06-01", onlyY)).toBe(700)
      })

      it("with the same term start, the rate dates break the tie", () => {
        const pair = [
          termed("a", "2023-01-01", [{ cptCode: "X", rate: 2000, effectiveDate: "2023-01-01" }]),
          termed("b", "2023-01-01", [{ cptCode: "X", rate: 1500, effectiveDate: "2024-06-01" }]),
        ]
        expect(priceWith(pair, "2025-06-01")).toBe(1500)
        expect(priceWith(pair, "2024-01-01")).toBe(2000)
      })

      it("a renewal whose rate is not yet in effect is dated by its term start, not left undated", () => {
        const pair = [
          termed("old", "2023-01-01", [{ cptCode: "X", rate: 4000 }]),
          termed("renewal", "2026-01-01", [{ cptCode: "X", rate: 5000, effectiveDate: "2026-02-01" }]),
        ]
        expect(priceWith(pair, "2026-01-15")).toBe(5000)
        expect(priceWith([...pair].reverse(), "2026-01-15")).toBe(5000)
        expect(priceWith(pair, "2025-06-01")).toBe(4000)
      })

      it("with the same term start, a rate not yet in effect counts from the term start and the higher amount wins", () => {
        const pair = [
          termed("a", "2026-01-01", [{ cptCode: "X", rate: 4000 }]),
          termed("b", "2026-01-01", [{ cptCode: "X", rate: 5000, effectiveDate: "2026-02-01" }]),
        ]
        expect(priceWith(pair, "2026-01-15")).toBe(5000)
        const lower = [pair[0]!, termed("b", "2026-01-01", [{ cptCode: "X", rate: 3000, effectiveDate: "2026-02-01" }])]
        expect(priceWith(lower, "2026-01-15")).toBe(4000)
      })

      it("a contract with no term start is placed by its rate dates", () => {
        const pair = [
          termed("termed", "2024-01-01", [{ cptCode: "X", rate: 2000 }]),
          termed("untermed", undefined, [{ cptCode: "X", rate: 1500, effectiveDate: "2025-01-01" }]),
        ]
        expect(priceWith(pair, "2025-06-01")).toBe(1500)
        const older = [pair[0]!, termed("untermed", undefined, [{ cptCode: "X", rate: 1500, effectiveDate: "2023-01-01" }])]
        expect(priceWith(older, "2025-06-01")).toBe(2000)
      })
    })

    describe("a contract is as current for a case as its oldest rate used", () => {
      const rule = { primaryPercent: 100, secondaryPercent: 50, additionalPercent: null }
      const two = { procedureCptCodes: ["X", "Y"] }

      it("one later-dated code does not make an old contract beat its renewal", () => {
        const pair = [
          contract(
            "old",
            "Aetna",
            [
              { cptCode: "X", rate: 2000, effectiveDate: "2023-01-01" },
              { cptCode: "Y", rate: 300, effectiveDate: "2025-03-01" },
            ],
            rule,
          ),
          contract(
            "renewal",
            "Aetna",
            [
              { cptCode: "X", rate: 1500, effectiveDate: "2024-01-01" },
              { cptCode: "Y", rate: 200, effectiveDate: "2024-01-01" },
            ],
            rule,
          ),
        ]
        expect(priceWith(pair, "2025-06-01", two)).toBe(1600)
        expect(priceWith([...pair].reverse(), "2025-06-01", two)).toBe(1600)
      })

      it("a case that uses only the amended code follows that code's date", () => {
        const pair = [
          contract("old", "Aetna", [
            { cptCode: "X", rate: 2000, effectiveDate: "2023-01-01" },
            { cptCode: "Y", rate: 300, effectiveDate: "2025-03-01" },
          ]),
          contract("renewal", "Aetna", [
            { cptCode: "X", rate: 1500, effectiveDate: "2024-01-01" },
            { cptCode: "Y", rate: 200, effectiveDate: "2024-01-01" },
          ]),
        ]
        const onlyY = { primaryCptCode: "Y", procedureCptCodes: ["Y"] }
        expect(priceWith(pair, "2025-06-01", onlyY)).toBe(300)
      })

      it("a code not yet in effect does not date the contract", () => {
        const pair = [
          contract("old", "Aetna", [
            { cptCode: "X", rate: 2000, effectiveDate: "2024-01-01" },
            { cptCode: "Y", rate: 300, effectiveDate: "2026-01-01" },
          ]),
          contract("older", "Aetna", [
            { cptCode: "X", rate: 2500, effectiveDate: "2023-01-01" },
            { cptCode: "Y", rate: 100, effectiveDate: "2023-01-01" },
          ]),
        ]
        expect(priceWith(pair, "2025-06-01", two)).toBe(2000)
      })
    })

    it("when dating cannot decide, a rule on one of the pair wins only if it pays more", () => {
      const rates = [
        { cptCode: "X", rate: 1000 },
        { cptCode: "Y", rate: 400 },
      ]
      const two = { procedureCptCodes: ["X", "Y"] }
      const pays = (rule: unknown) =>
        priceWith([contract("a", "Aetna", rates), contract("b", "Aetna", rates, rule)], "2025-06-01", two)
      expect(pays({ primaryPercent: 100, secondaryPercent: 50, additionalPercent: null })).toBe(1200)
      expect(pays({ primaryPercent: 80, secondaryPercent: 10, additionalPercent: null })).toBe(1000)
    })
  })

  it("a link prices from the linked contract's rule only", () => {
    const anthem = {
      id: "pc-anthem",
      payorName: "Anthem",
      payorType: "commercial" as const,
      cptRates: rates,
    }
    expect(price(RULE, { payorContractId: "pc-anthem" }, [anthem])).toBe(10000)
    expect(price(RULE, { payorClass: "Anthem", payorContractId: "pc-aetna" }, [anthem])).toBe(12000)
  })

  it("a case out of the contract's term is still $0 under a rule", () => {
    const termed = {
      ...aetna(RULE),
      effectiveDate: new Date("2026-01-01"),
      expirationDate: new Date("2026-12-31"),
    }
    expect(
      resolveCaseReimbursement(
        {
          storedReimbursement: 0,
          payorClass: "Aetna",
          payorContractId: null,
          primaryCptCode: "27447",
          procedureCptCodes: ["29881"],
        },
        buildCptRateSchedule([termed]),
        when,
      ),
    ).toBe(0)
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
  const resolve = (c: Partial<CaseForReimbursement>) =>
    resolveCase(
      {
        storedReimbursement: 0,
        payorClass: null,
        payorContractId: null,
        primaryCptCode: "X",
        procedureCptCodes: [],
        ...c,
      },
      schedule,
      new Date("2025-06-01"),
      new Date("2025-06-15"),
    )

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

  it("a name match is the name_matched basis", () => {
    expect(resolve({ payorClass: "Aetna PPO" })).toEqual({
      amount: 800,
      basis: "name_matched",
      payorContractId: "pc-aetna",
    })
  })

  it("a commercial payor with no contract of its own is pooled and names the contract used", () => {
    expect(resolve({ payorClass: "Cigna" })).toEqual({
      amount: 1000,
      basis: "pooled",
      payorContractId: "pc-anthem",
    })
    expect(resolve({ payorClass: "Commercial" }).basis).toBe("pooled")
  })

  it("an unpriced case has no basis and no contract, whatever the selection was", () => {
    const none = { amount: 0, basis: "none", payorContractId: null }
    expect(resolve({ payorClass: "Medicare" })).toEqual(none)
    expect(resolve({ payorClass: null })).toEqual(none)
    expect(resolve({ payorClass: "Cigna", primaryCptCode: "UNRATED" })).toEqual(none)
    expect(resolve({ payorClass: "Aetna", primaryCptCode: "UNRATED" })).toEqual(none)
    expect(
      resolve({ payorClass: "Aetna", payorContractId: "pc-aetna", primaryCptCode: "UNRATED" }),
    ).toEqual(none)
  })

  it("a link to a contract outside the facility list is ignored and the basis follows the payorClass", () => {
    expect(resolve({ payorClass: "Aetna", payorContractId: "pc-gone" }).basis).toBe("name_matched")
    expect(resolve({ payorClass: "Cigna", payorContractId: "pc-gone" }).basis).toBe("pooled")
  })

  it("a payor name that matches two different payors' contracts is pooled, not name_matched", () => {
    const texas = { ...anthem, id: "pc-tx", payorName: "Blue Cross Blue Shield of Texas" }
    const ohio = {
      ...anthem,
      id: "pc-oh",
      payorName: "Blue Cross Blue Shield of Ohio",
      cptRates: [{ cptCode: "X", rate: 1200 }],
    }
    const generic = {
      ...anthem,
      id: "pc-generic",
      payorName: "Blue Cross Blue Shield",
      cptRates: [{ cptCode: "X", rate: 900 }],
    }
    const price = (contracts: Array<typeof anthem>, payorClass: string) =>
      resolveCase(
        {
          storedReimbursement: 0,
          payorClass,
          payorContractId: null,
          primaryCptCode: "X",
          procedureCptCodes: [],
        },
        buildCptRateSchedule(contracts),
        new Date("2025-06-01"),
      )
    expect(price([texas, ohio], "Blue Cross Blue Shield")).toEqual({
      amount: 1200,
      basis: "pooled",
      payorContractId: "pc-oh",
    })
    expect(price([texas, ohio, generic], "Blue Cross Blue Shield").basis).toBe("pooled")
    expect(price([texas, ohio], "Blue Cross Blue Shield of Texas")).toEqual({
      amount: 1000,
      basis: "name_matched",
      payorContractId: "pc-tx",
    })
    expect(price([texas, generic], "Blue Cross Blue Shield of Texas").basis).toBe("name_matched")
    expect(price([texas, generic], "Blue Cross Blue Shield").basis).toBe("name_matched")
  })

  it("the basis is the selection the schedule made, on the single-contract schedule too", () => {
    const single = buildCptRateSchedule([anthem], [anthem, aetna])
    const c = {
      storedReimbursement: 0,
      payorClass: "Cigna",
      payorContractId: null,
      primaryCptCode: "X",
      procedureCptCodes: [],
    }
    expect(single.contractSelection(c).basis).toBe("pooled")
    expect(resolveCase(c, single, new Date("2025-06-01")).basis).toBe("pooled")
    expect(schedule.contractSelection({ ...c, payorClass: "Aetna" }).basis).toBe("name_matched")
    expect([...schedule.compatibleContractIds(c)].sort()).toEqual(
      [...schedule.contractSelection(c).ids].sort(),
    )
  })

  it("equal amounts from two pooled contracts name the same contract whatever the order", () => {
    const tie = { ...aetna, cptRates: [{ cptCode: "X", rate: 1000 }] }
    const c = {
      storedReimbursement: 0,
      payorClass: "Cigna",
      payorContractId: null,
      primaryCptCode: "X",
      procedureCptCodes: [],
    }
    const when = new Date("2025-06-01")
    expect(resolveCase(c, buildCptRateSchedule([anthem, tie]), when).payorContractId).toBe("pc-aetna")
    expect(resolveCase(c, buildCptRateSchedule([tie, anthem]), when).payorContractId).toBe("pc-aetna")
  })
})
