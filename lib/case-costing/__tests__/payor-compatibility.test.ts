import { describe, it, expect } from "vitest"
import {
  casePayorMixClass,
  casePayorProfile,
  casesCompatibleWithPayorContract,
  compatiblePayorContracts,
  linkedPayorContract,
  payorContractSelectionForCase,
  payorContractsForCase,
  payorNameMatches,
  type PayorContractType,
} from "../payor-compatibility"
import { classifyPayorClass, payorMixClassForContractType } from "../payor-mix"
import { payorNameTokens } from "../payor-name"

type Contract = { id: string; payorName: string; payorType: PayorContractType }

const ANTHEM: Contract = {
  id: "anthem",
  payorName: "Anthem, Inc. dba Anthem Blue Cross and Blue Shield",
  payorType: "commercial",
}
const ANTHEM_HMO: Contract = {
  id: "anthem-2",
  payorName: "Anthem Blue Cross HMO",
  payorType: "commercial",
}
const AETNA: Contract = { id: "aetna", payorName: "Aetna", payorType: "commercial" }
const UHC: Contract = { id: "uhc", payorName: "UnitedHealthcare", payorType: "commercial" }
const AETNA_MA: Contract = {
  id: "aetna-ma",
  payorName: "Aetna Medicare Advantage",
  payorType: "medicare_advantage",
}
const HUMANA_MA: Contract = {
  id: "humana-ma",
  payorName: "Humana Gold Plus",
  payorType: "medicare_advantage",
}
const MOLINA: Contract = {
  id: "molina",
  payorName: "Molina Healthcare",
  payorType: "medicaid_managed",
}
const WC: Contract = { id: "wc", payorName: "State Fund", payorType: "workers_comp" }
const TRICARE: Contract = { id: "tricare", payorName: "Tricare West", payorType: "commercial" }

function ids(payorClass: string | null, contracts: Contract[]): string[] {
  return compatiblePayorContracts(contracts, casePayorProfile(payorClass)).map((c) => c.id)
}

const FACILITY = [ANTHEM, AETNA, AETNA_MA, MOLINA]

describe("compatiblePayorContracts", () => {
  it.each([
    ["blank", null, []],
    ["empty string", "", []],
    ["Unknown", "Unknown", []],
    ["N/A", "N/A", []],
    ["Self-Pay", "Self-Pay", []],
    ["self pay", "self pay", []],
    ["Cash", "Cash", []],
    ["Uninsured", "Uninsured", []],
    ["Private Pay", "Private Pay", []],
    ["plain Medicare", "Medicare", []],
    ["Medicare Part B", "Medicare Part B", []],
    ["Medicare Advantage with no name match is unpriced", "Medicare Advantage", []],
    ["Medicare HMO with no name match is unpriced", "Medicare HMO", []],
    ["Medicare Part C with no name match is unpriced", "Medicare Part C", []],
    ["Aetna Medicare name-matches the MA contract", "Aetna Medicare", ["aetna-ma"]],
    ["Humana Medicare with no Humana MA contract", "Humana Medicare", []],
    ["plain Medicaid", "Medicaid", []],
    ["Medicaid MCO with no name match is unpriced", "Medicaid MCO", []],
    ["Medicaid Managed Care with no name match is unpriced", "Medicaid Managed Care", []],
    ["Medicaid State Plan is fee-for-service", "Medicaid State Plan", []],
    ["Medicaid Health Plan with no name match is unpriced", "Medicaid Health Plan", []],
    ["Medicaid Molina name match", "Medicaid - Molina", ["molina"]],
    ["Molina alone is a Medicaid managed brand", "Molina", ["molina"]],
    ["Aetna Better Health is Medicaid, never priced from the commercial Aetna contract", "Aetna Better Health", []],
    ["UHC Community Plan with no UHC Medicaid contract is unpriced", "UnitedHealthcare Community Plan", []],
    ["MCD HMO with no name match is unpriced", "MCD HMO", []],
    ["MCR is fee-for-service Medicare", "MCR", []],
    ["MCR HMO with no name match is unpriced", "MCR HMO", []],
    ["MA PPO with no name match is unpriced", "MA PPO", []],
    ["Private Insurance names no payor and is unpriced", "Private Insurance", []],
    ["Commercial Insurance names no payor and is unpriced", "Commercial Insurance", []],
    ["PPO names no payor and is unpriced", "PPO", []],
    ["HMO names no payor and is unpriced", "HMO", []],
    ["Worker's Comp with no WC contract", "Worker's Comp", []],
    ["Workers Compensation with no WC contract", "Workers Compensation", []],
    ["WC with no WC contract", "WC", []],
    ["Medicare/Medicaid classifies medicaid with no name match", "Medicare/Medicaid", []],
    ["Workers Comp with no WC contract", "Workers Comp", []],
    ["Tricare with no Tricare contract", "Tricare", []],
    ["VA", "VA", []],
    ["Commercial names no payor and is unpriced", "Commercial", []],
    ["Aetna PPO narrows to Aetna", "Aetna PPO", ["aetna"]],
    ["Anthem BCBS narrows to the dba name", "Anthem BCBS", ["anthem"]],
    ["Cigna has no contract of its own and is unpriced", "Cigna", []],
  ] as const)("%s", (_label, payorClass, expected) => {
    expect(ids(payorClass, FACILITY)).toEqual(expected)
  })

  it("workers comp prices only from a workers comp contract its name matches", () => {
    expect(ids("Workers Comp - State Fund", [ANTHEM, WC])).toEqual(["wc"])
    expect(ids("Workers Comp", [ANTHEM])).toEqual([])
    for (const spelling of [
      "Worker's Comp",
      "Worker\u2019s Comp",
      "Workers Compensation",
      "Workmen's Compensation",
      "Work Comp",
      "W/C",
      "WC",
    ]) {
      expect(ids(spelling, [ANTHEM, WC])).toEqual([])
    }
  })

  it("a Medicaid managed brand never prices from a commercial contract", () => {
    expect(ids("Aetna Better Health", [ANTHEM, AETNA])).toEqual([])
    const betterHealth: Contract = {
      id: "abh",
      payorName: "Aetna Better Health of Virginia",
      payorType: "medicaid_managed",
    }
    expect(ids("Aetna Better Health", [AETNA, MOLINA, betterHealth])).toEqual(["abh"])
  })

  it("Medicare Advantage text with no name match is unpriced, never pooled across MA contracts", () => {
    expect(ids("Medicare Advantage", [AETNA_MA, HUMANA_MA, ANTHEM])).toEqual([])
    expect(ids("Humana Medicare Advantage", [AETNA_MA, HUMANA_MA])).toEqual(["humana-ma"])
  })

  it("Tricare prices only by name match to any contract", () => {
    expect(ids("Tricare", [ANTHEM, TRICARE])).toEqual(["tricare"])
  })

  it("a commercial case whose payor has no contract of its own is unpriced, even with one commercial contract", () => {
    expect(ids("Commercial", [AETNA])).toEqual([])
    expect(ids("Cigna PPO", [AETNA])).toEqual([])
    expect(ids("Aetna PPO", [AETNA])).toEqual(["aetna"])
  })

  it("two commercial contracts narrow by name and never fall back to a pool", () => {
    expect(ids("Anthem BCBS", [ANTHEM, ANTHEM_HMO, AETNA])).toEqual(["anthem", "anthem-2"])
    expect(ids("Aetna", [ANTHEM, ANTHEM_HMO])).toEqual([])
    expect(ids("UHC Choice Plus", [ANTHEM, UHC])).toEqual(["uhc"])
    expect(ids("United Healthcare", [ANTHEM, UHC])).toEqual(["uhc"])
  })

  it("Blue Shield of California does not name-match an Anthem contract and is unpriced", () => {
    expect(payorNameMatches("Blue Shield of California", ANTHEM.payorName)).toBe(false)
    expect(classifyPayorClass("Blue Shield of California")).toBe("commercial")
    expect(ids("Blue Shield of California", [ANTHEM, AETNA])).toEqual([])
    expect(ids("Blue Shield of California", [ANTHEM, AETNA_MA])).toEqual([])
  })
})

describe("Medicare and Medicaid cases price only by name match", () => {
  it("supplement, secondary and split-payor spellings with no name match are unpriced", () => {
    for (const payorClass of [
      "Medicare Supplement PPO",
      "Medicare Secondary HMO",
      "PPO - Medicare",
      "Medicare/Cigna PPO",
      "MA",
    ]) {
      expect(ids(payorClass, [AETNA_MA, HUMANA_MA, ANTHEM])).toEqual([])
    }
    expect(ids("Medicare/Aetna PPO", [AETNA_MA, HUMANA_MA, ANTHEM])).toEqual(["aetna-ma"])
  })

  it("Medicare Advantage Secondary is unpriced", () => {
    expect(ids("Medicare Advantage Secondary", [AETNA_MA, HUMANA_MA, ANTHEM])).toEqual([])
  })

  it("a Massachusetts MA suffix stays commercial and never prices from MA contracts", () => {
    for (const payorClass of [
      "BCBS of MA",
      "Blue Cross Blue Shield of MA",
      "BCBS MA",
      "Blue Cross MA",
      "BCBS of MA HMO",
      "BCBS MA PPO",
      "Anthem MA",
    ]) {
      expect(classifyPayorClass(payorClass)).toBe("commercial")
      expect(ids(payorClass, [ANTHEM, AETNA_MA, HUMANA_MA])).toEqual(["anthem"])
    }
    expect(ids("Harvard Pilgrim MA", [ANTHEM, AETNA_MA, HUMANA_MA])).toEqual([])
    expect(ids("PPO MA", [ANTHEM, AETNA_MA, HUMANA_MA])).toEqual([])
  })

  it("brand plus MA prices from Medicare Advantage contracts, never commercial", () => {
    expect(ids("Humana MA", [AETNA, AETNA_MA, HUMANA_MA])).toEqual(["humana-ma"])
    expect(ids("Aetna MA", [AETNA, AETNA_MA, HUMANA_MA])).toEqual(["aetna-ma"])
    expect(ids("Kaiser Senior Advantage", [AETNA, AETNA_MA])).toEqual([])
    expect(ids("Kaiser Senior Advantage", [AETNA])).toEqual([])
  })

  it("marketplace products of Medicaid brands classify commercial and never price from a Medicaid contract", () => {
    expect(classifyPayorClass("Molina Marketplace")).toBe("commercial")
    expect(ids("Molina Marketplace", [ANTHEM, MOLINA])).toEqual([])
    expect(ids("CareSource Marketplace", [ANTHEM, MOLINA])).toEqual([])
    expect(ids("Community Plan", [ANTHEM, MOLINA])).toEqual([])
    expect(ids("Better Health", [ANTHEM, MOLINA])).toEqual([])
  })

  it("glued Blue Cross spellings name-match the Anthem contract", () => {
    expect(ids("BlueCross BlueShield", [ANTHEM, AETNA])).toEqual(["anthem"])
    expect(ids("BCBSTX", [ANTHEM, AETNA])).toEqual([])
  })
})

describe("classifier quirks are pinned, not fixed", () => {
  it("Humana alone classifies commercial and never prices from an MA contract", () => {
    expect(classifyPayorClass("Humana")).toBe("commercial")
    expect(ids("Humana", [AETNA, HUMANA_MA])).toEqual([])
  })

  it("Medicare/Medicaid classifies medicaid", () => {
    expect(classifyPayorClass("Medicare/Medicaid")).toBe("medicaid")
  })
})

describe("payorNameMatches", () => {
  it.each([
    ["Anthem BCBS", ANTHEM.payorName, true],
    ["anthem blue cross blue shield", ANTHEM.payorName, true],
    ["Aetna Medicare", AETNA_MA.payorName, true],
    ["Medicare", AETNA_MA.payorName, false],
    ["Medicare Advantage", AETNA_MA.payorName, false],
    ["UHC", "UnitedHealthcare", true],
    ["United", "United Healthcare Insurance Company", true],
    ["Blue Shield of California", ANTHEM.payorName, false],
    ["Health Plan", "Aetna Health Plan", false],
    ["Health First", "First Choice Health", false],
    ["First Choice Health", "Health First", false],
    ["Health First", "Health First Health Plans, Inc.", true],
    ["Health First Health Plans, Inc.", "Health First", true],
    ["First Health", "Health First", false],
    ["First Health", "First Health Network", true],
    ["First Choice", "First Choice Health", true],
    ["First Choice Health", "First Choice", true],
    ["Choice", "First Choice Health", true],
    ["Premier", "Premier Health Plan", true],
    ["Health Partners", "Partners Health Plan", false],
    ["Anthem", ANTHEM.payorName, true],
    [ANTHEM.payorName, "Anthem", true],
    ["BC/BS", ANTHEM.payorName, true],
    ["Aetna Health", "Aetna Life Insurance Company", true],
    ["Cigna", "Cigna Health and Life Insurance Company", true],
    ["Humana", HUMANA_MA.payorName, true],
    ["Tricare", TRICARE.payorName, true],
    ["Molina", MOLINA.payorName, true],
    ["Worker's Comp", "S Corp Workers Comp", false],
    ["", "Aetna", false],
  ] as const)("%s ~ %s → %s", (a, b, expected) => {
    expect(payorNameMatches(a, b)).toBe(expected)
  })
})

describe("a lone non-brand token does not price a case", () => {
  const FIRST_CHOICE: Contract = {
    id: "first-choice",
    payorName: "First Choice Health",
    payorType: "commercial",
  }
  const HEALTH_FIRST: Contract = {
    id: "health-first",
    payorName: "Health First Health Plans",
    payorType: "commercial",
  }

  it("Health First narrows to its own contract, not First Choice Health", () => {
    expect(ids("Health First", [FIRST_CHOICE, HEALTH_FIRST])).toEqual(["health-first"])
    expect(ids("First Choice Health", [FIRST_CHOICE, HEALTH_FIRST])).toEqual(["first-choice"])
  })

  it("an unclassified Health First case is not priced from First Choice Health", () => {
    expect(classifyPayorClass("Health First")).toBe("other")
    expect(ids("Health First", [FIRST_CHOICE])).toEqual([])
    expect(ids("Health First", [HEALTH_FIRST])).toEqual(["health-first"])
  })
})

describe("payorNameTokens", () => {
  it("drops stopwords and expands aliases", () => {
    expect(payorNameTokens("Anthem, Inc. dba Anthem Blue Cross and Blue Shield")).toEqual([
      "anthem",
      "anthem",
      "blue",
      "cross",
      "blue",
      "shield",
    ])
    expect(payorNameTokens("BCBS of Texas")).toEqual(["blue", "cross", "blue", "shield", "texas"])
    expect(payorNameTokens("UHC")).toEqual(["unitedhealthcare"])
    expect(payorNameTokens("The Insurance Company LLC")).toEqual([])
  })
})

describe("casesCompatibleWithPayorContract", () => {
  it("a case belongs to a contract only when the facility-wide rule picks that contract", () => {
    const toAetna = casesCompatibleWithPayorContract("aetna", [ANTHEM, AETNA, AETNA_MA])
    expect(toAetna({ payorClass: "Aetna PPO", payorContractId: null })).toBe(true)
    expect(toAetna({ payorClass: "Commercial", payorContractId: null })).toBe(false)
    expect(toAetna({ payorClass: "Anthem BCBS", payorContractId: null })).toBe(false)
    expect(toAetna({ payorClass: "Aetna Medicare", payorContractId: null })).toBe(false)
    expect(toAetna({ payorClass: "Medicare", payorContractId: null })).toBe(false)
    expect(toAetna({ payorClass: null, payorContractId: null })).toBe(false)
  })
})

describe("an explicit payor-contract link", () => {
  const contracts = [ANTHEM, ANTHEM_HMO, AETNA, AETNA_MA]

  it("resolves to the linked contract alone, whatever payorClass says", () => {
    for (const payorClass of ["Anthem BCBS", "Aetna PPO", "Commercial", "Medicare", "Self-Pay", null]) {
      expect(
        payorContractsForCase(contracts, { payorClass, payorContractId: "anthem-2" }).map(
          (c) => c.id,
        ),
        `${payorClass}`,
      ).toEqual(["anthem-2"])
    }
  })

  it("falls back to the payorClass heuristic when the link is null or not in the list", () => {
    for (const payorClass of ["Anthem BCBS", "Aetna PPO", "Commercial", "Medicare", "Self-Pay", null]) {
      const heuristic = ids(payorClass, contracts)
      for (const payorContractId of [null, undefined, "", "other-facility"]) {
        expect(
          payorContractsForCase(contracts, { payorClass, payorContractId }).map((c) => c.id),
          `${payorClass} / ${payorContractId}`,
        ).toEqual(heuristic)
      }
    }
  })

  it("linkedPayorContract only finds a contract in the list", () => {
    expect(linkedPayorContract(contracts, "aetna")).toBe(AETNA)
    expect(linkedPayorContract(contracts, "missing")).toBeNull()
    expect(linkedPayorContract(contracts, null)).toBeNull()
  })

  it("a linked case counts toward its contract only, not the ones payorClass would match", () => {
    const toAnthem = casesCompatibleWithPayorContract("anthem", contracts)
    const toAnthemHmo = casesCompatibleWithPayorContract("anthem-2", contracts)
    const toAetna = casesCompatibleWithPayorContract("aetna", contracts)
    const unlinked = { payorClass: "Anthem BCBS", payorContractId: null }
    expect(toAnthem(unlinked)).toBe(true)
    expect(toAnthemHmo(unlinked)).toBe(true)
    const linked = { payorClass: "Anthem BCBS", payorContractId: "anthem-2" }
    expect(toAnthem(linked)).toBe(false)
    expect(toAnthemHmo(linked)).toBe(true)
    expect(toAetna(linked)).toBe(false)
    const crossPayor = { payorClass: "Anthem BCBS", payorContractId: "aetna" }
    expect(toAetna(crossPayor)).toBe(true)
    expect(toAnthem(crossPayor)).toBe(false)
  })

  it("a stale link does not disturb the memoised payorClass answer", () => {
    const toAnthem = casesCompatibleWithPayorContract("anthem", contracts)
    expect(toAnthem({ payorClass: "Anthem BCBS", payorContractId: "aetna" })).toBe(false)
    expect(toAnthem({ payorClass: "Anthem BCBS", payorContractId: null })).toBe(true)
    expect(toAnthem({ payorClass: "Anthem BCBS", payorContractId: "gone" })).toBe(true)
  })
})

describe("payor-mix class of a case", () => {
  const contracts = [ANTHEM, AETNA_MA, MOLINA, WC]

  it("maps every contract payor type onto a payor-mix class", () => {
    expect(payorMixClassForContractType("commercial")).toBe("commercial")
    expect(payorMixClassForContractType("medicare_advantage")).toBe("medicare")
    expect(payorMixClassForContractType("medicaid_managed")).toBe("medicaid")
    expect(payorMixClassForContractType("workers_comp")).toBe("workers_comp")
    expect(payorMixClassForContractType("something_new")).toBeNull()
    expect(payorMixClassForContractType("toString")).toBeNull()
    expect(payorMixClassForContractType(null)).toBeNull()
  })

  it("a valid link uses the linked contract's type, whatever payorClass says", () => {
    expect(casePayorMixClass(contracts, { payorClass: "Aetna", payorContractId: "aetna-ma" })).toBe("medicare")
    expect(casePayorMixClass(contracts, { payorClass: null, payorContractId: "molina" })).toBe("medicaid")
    expect(casePayorMixClass(contracts, { payorClass: "Self-Pay", payorContractId: "anthem" })).toBe("commercial")
    expect(casePayorMixClass(contracts, { payorClass: "Medicare", payorContractId: "wc" })).toBe("workers_comp")
  })

  it("no link, a stale link or an unmapped contract type falls back to classifyPayorClass", () => {
    for (const payorClass of ["Aetna", "Medicare", "Molina", "Self-Pay", "Tricare", null]) {
      for (const payorContractId of [null, undefined, "", "gone"]) {
        expect(
          casePayorMixClass(contracts, { payorClass, payorContractId }),
          `${payorClass} / ${payorContractId}`,
        ).toBe(classifyPayorClass(payorClass))
      }
    }
    const odd = [{ id: "odd", payorName: "Odd", payorType: "something_new" }]
    expect(casePayorMixClass(odd, { payorClass: "Medicare", payorContractId: "odd" })).toBe("medicare")
  })
})

describe("payorContractSelectionForCase names how the contracts were chosen", () => {
  const contracts = [
    { id: "anthem", payorName: "Anthem Blue Cross", payorType: "commercial" },
    { id: "aetna", payorName: "Aetna", payorType: "commercial" },
    { id: "ma", payorName: "Humana Medicare Advantage", payorType: "medicare_advantage" },
    { id: "wc", payorName: "Travelers", payorType: "workers_comp" },
  ]
  const select = (payorClass: string | null, payorContractId: string | null = null) => {
    const selection = payorContractSelectionForCase(contracts, { payorClass, payorContractId })
    return [selection.basis, selection.contracts.map((c) => c.id)]
  }

  it("a valid link is linked, whatever the payorClass says", () => {
    expect(select("Medicare", "aetna")).toEqual(["linked", ["aetna"]])
    expect(select(null, "wc")).toEqual(["linked", ["wc"]])
  })

  it("a name match is name_matched", () => {
    expect(select("Aetna PPO")).toEqual(["name_matched", ["aetna"]])
    expect(select("Humana Medicare")).toEqual(["name_matched", ["ma"]])
  })

  it("a class with no name match is none, never pooled across that class", () => {
    expect(select("Cigna")).toEqual(["none", []])
    expect(select("Commercial")).toEqual(["none", []])
    expect(select("Medicare Advantage")).toEqual(["none", []])
    expect(select("Workers Comp")).toEqual(["none", []])
    expect(select("Travelers Workers Comp")).toEqual(["name_matched", ["wc"]])
  })

  it("nothing compatible is none, and an invalid link falls back to the payorClass", () => {
    expect(select("Medicare")).toEqual(["none", []])
    expect(select("Self-Pay")).toEqual(["none", []])
    expect(select(null)).toEqual(["none", []])
    expect(select("Cigna", "gone")).toEqual(["none", []])
    expect(select("Aetna PPO", "gone")).toEqual(["name_matched", ["aetna"]])
    expect(
      payorContractSelectionForCase([], { payorClass: "Cigna", payorContractId: null }).basis,
    ).toBe("none")
  })

  it("a name that matches contracts of different payors is name_matched across all of them", () => {
    const blues = [
      { id: "tx", payorName: "Blue Cross Blue Shield of Texas", payorType: "commercial" },
      { id: "oh", payorName: "Blue Cross Blue Shield of Ohio", payorType: "commercial" },
      { id: "aetna", payorName: "Aetna", payorType: "commercial" },
    ]
    const pick = (payorClass: string) => {
      const selection = payorContractSelectionForCase(blues, { payorClass, payorContractId: null })
      return [selection.basis, selection.contracts.map((c) => c.id)]
    }
    expect(pick("Blue Cross Blue Shield")).toEqual(["name_matched", ["tx", "oh"]])
    expect(pick("Blue Cross Blue Shield of Ohio")).toEqual(["name_matched", ["oh"]])
  })

  it("selects exactly the contracts payorContractsForCase returns", () => {
    for (const [payorClass, link] of [
      ["Aetna PPO", null],
      ["Cigna", null],
      ["Medicare", null],
      ["Medicare", "aetna"],
      [null, null],
    ] as const) {
      const c = { payorClass, payorContractId: link }
      expect(payorContractSelectionForCase(contracts, c).contracts).toEqual(
        payorContractsForCase(contracts, c),
      )
    }
  })
})
