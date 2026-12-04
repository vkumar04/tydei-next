import { describe, it, expect } from "vitest"
import {
  casePayorMixClass,
  casesCompatibleWithPayorContract,
  linkedPayorContract,
  payorContractSelectionForCase,
  payorContractsForCase,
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
const AETNA_MA: Contract = {
  id: "aetna-ma",
  payorName: "Aetna Medicare Advantage",
  payorType: "medicare_advantage",
}
const MOLINA: Contract = {
  id: "molina",
  payorName: "Molina Healthcare",
  payorType: "medicaid_managed",
}
const WC: Contract = { id: "wc", payorName: "State Fund", payorType: "workers_comp" }

const FACILITY = [ANTHEM, AETNA, AETNA_MA, MOLINA, WC]

function ids(payorClass: string | null, contracts: Contract[]): string[] {
  return payorContractsForCase(contracts, { payorClass, payorContractId: null }).map((c) => c.id)
}

describe("an unlinked case pools every rate-eligible contract at the facility", () => {
  it.each([
    ["blank", null],
    ["empty string", ""],
    ["Unknown", "Unknown"],
    ["Self-Pay", "Self-Pay"],
    ["Medicare", "Medicare"],
    ["Medicare Advantage", "Medicare Advantage"],
    ["Medicaid MCO", "Medicaid MCO"],
    ["Commercial", "Commercial"],
    ["Cigna, which has no contract of its own", "Cigna"],
    ["Aetna PPO", "Aetna PPO"],
    ["Workers Comp", "Workers Comp"],
    ["Tricare", "Tricare"],
  ] as const)("%s", (_label, payorClass) => {
    expect(ids(payorClass, FACILITY)).toEqual(FACILITY.map((c) => c.id))
  })

  it("pools contracts of every payor type together", () => {
    const types = new Set(
      payorContractsForCase(FACILITY, { payorClass: "Aetna PPO", payorContractId: null }).map(
        (c) => c.payorType,
      ),
    )
    expect([...types].sort()).toEqual([
      "commercial",
      "medicaid_managed",
      "medicare_advantage",
      "workers_comp",
    ])
  })

  it("a facility with no rate-eligible contracts prices nothing", () => {
    expect(ids("Aetna PPO", [])).toEqual([])
  })
})

describe("classifyPayorClass still classifies for payor mix", () => {
  it("keeps the pinned classifications", () => {
    expect(classifyPayorClass("Blue Shield of California")).toBe("commercial")
    expect(classifyPayorClass("Molina Marketplace")).toBe("commercial")
    expect(classifyPayorClass("Humana")).toBe("commercial")
    expect(classifyPayorClass("Medicare/Medicaid")).toBe("medicaid")
    expect(classifyPayorClass("Health First")).toBe("other")
    for (const payorClass of [
      "BCBS of MA",
      "Blue Cross Blue Shield of MA",
      "BCBS MA",
      "Blue Cross MA",
      "BCBS of MA HMO",
      "BCBS MA PPO",
      "Anthem MA",
    ]) {
      expect.soft(classifyPayorClass(payorClass), payorClass).toBe("commercial")
    }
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
  it("every unlinked case counts on every contract's card, whatever its payor", () => {
    const toAetna = casesCompatibleWithPayorContract("aetna", FACILITY)
    for (const payorClass of ["Aetna PPO", "Commercial", "Anthem BCBS", "Medicare", "Cigna", null]) {
      expect.soft(toAetna({ payorClass, payorContractId: null }), `${payorClass}`).toBe(true)
    }
  })

  it("a case linked to another contract is left off this card", () => {
    const toAetna = casesCompatibleWithPayorContract("aetna", FACILITY)
    const toAnthem = casesCompatibleWithPayorContract("anthem", FACILITY)
    const linked = { payorClass: "Aetna PPO", payorContractId: "anthem" }
    expect(toAetna(linked)).toBe(false)
    expect(toAnthem(linked)).toBe(true)
  })

  it("a stale link is ignored and the case counts everywhere", () => {
    const toAetna = casesCompatibleWithPayorContract("aetna", FACILITY)
    expect(toAetna({ payorClass: "Anthem BCBS", payorContractId: "gone" })).toBe(true)
  })
})

describe("an explicit payor-contract link", () => {
  const contracts = [ANTHEM, ANTHEM_HMO, AETNA, AETNA_MA]

  it("resolves to the linked contract alone, whatever payorClass says", () => {
    for (const payorClass of ["Anthem BCBS", "Aetna PPO", "Commercial", "Medicare", "Self-Pay", null]) {
      expect
        .soft(
          payorContractsForCase(contracts, { payorClass, payorContractId: "anthem-2" }).map(
            (c) => c.id,
          ),
          `${payorClass}`,
        )
        .toEqual(["anthem-2"])
    }
  })

  it("falls back to the pool when the link is null or not in the list", () => {
    for (const payorContractId of [null, undefined, "", "other-facility"]) {
      expect
        .soft(
          payorContractsForCase(contracts, { payorClass: "Aetna PPO", payorContractId }).map(
            (c) => c.id,
          ),
          `${payorContractId}`,
        )
        .toEqual(contracts.map((c) => c.id))
    }
  })

  it("linkedPayorContract only finds a contract in the list", () => {
    expect(linkedPayorContract(contracts, "aetna")).toBe(AETNA)
    expect(linkedPayorContract(contracts, "missing")).toBeNull()
    expect(linkedPayorContract(contracts, null)).toBeNull()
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
        expect
          .soft(casePayorMixClass(contracts, { payorClass, payorContractId }), `${payorClass} / ${payorContractId}`)
          .toBe(classifyPayorClass(payorClass))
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
  const all = contracts.map((c) => c.id)
  const select = (payorClass: string | null, payorContractId: string | null = null) => {
    const selection = payorContractSelectionForCase(contracts, { payorClass, payorContractId })
    return [selection.basis, selection.contracts.map((c) => c.id)]
  }

  it("a valid link is linked, whatever the payorClass says", () => {
    expect(select("Medicare", "aetna")).toEqual(["linked", ["aetna"]])
    expect(select(null, "wc")).toEqual(["linked", ["wc"]])
  })

  it("an unlinked case is pooled across every contract, whatever its payor", () => {
    for (const payorClass of ["Aetna PPO", "Cigna", "Commercial", "Medicare Advantage", "Self-Pay", null]) {
      expect.soft(select(payorClass), `${payorClass}`).toEqual(["pooled", all])
    }
  })

  it("an invalid link falls back to the pool, and no contracts is none", () => {
    expect(select("Cigna", "gone")).toEqual(["pooled", all])
    expect(
      payorContractSelectionForCase([], { payorClass: "Cigna", payorContractId: null }).basis,
    ).toBe("none")
    expect(
      payorContractSelectionForCase([], { payorClass: "Cigna", payorContractId: "aetna" }).basis,
    ).toBe("none")
  })

  it("selects exactly the contracts payorContractsForCase returns", () => {
    for (const [payorClass, link] of [
      ["Aetna PPO", null],
      ["Cigna", null],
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
