import { describe, it, expect } from "vitest"
import {
  formatMultiProcedureRule,
  multiProcedurePayable,
  multiProcedureRuleFromExtraction,
  multiProcedureRuleFromForm,
  multiProcedureRuleToForm,
  multiProcedureRuleToJson,
  parseMultiProcedureRule,
  sameMultiProcedureRule,
} from "../multi-procedure-rule"
import { multiProcedureRuleSchema } from "@/lib/validators/payor-contracts"

describe("parseMultiProcedureRule", () => {
  it.each([
    ["an empty object, the column default", {}],
    ["null", null],
    ["undefined", undefined],
    ["an array", [100, 50]],
    ["a string", "100/50"],
    ["a number", 50],
    ["an object with unrelated keys", { note: "see contract" }],
  ])("returns null for %s", (_label, raw) => {
    expect(parseMultiProcedureRule(raw)).toBeNull()
  })

  it("reads the canonical shape", () => {
    expect(
      parseMultiProcedureRule({ primaryPercent: 100, secondaryPercent: 50, additionalPercent: 25 }),
    ).toEqual({ primaryPercent: 100, secondaryPercent: 50, additionalPercent: 25 })
    expect(
      parseMultiProcedureRule({ primaryPercent: 100, secondaryPercent: 50, additionalPercent: null }),
    ).toEqual({ primaryPercent: 100, secondaryPercent: 50, additionalPercent: null })
  })

  it("reads the extraction shape with the additional percent left out", () => {
    expect(parseMultiProcedureRule({ primaryPercent: 100, secondaryPercent: 50 })).toEqual({
      primaryPercent: 100,
      secondaryPercent: 50,
      additionalPercent: null,
    })
  })

  it("reads the legacy admin-dialog shape { primary, secondary }", () => {
    expect(parseMultiProcedureRule({ primary: 100, secondary: 50 })).toEqual({
      primaryPercent: 100,
      secondaryPercent: 50,
      additionalPercent: null,
    })
    expect(parseMultiProcedureRule({ secondary: 60 })).toEqual({
      primaryPercent: 100,
      secondaryPercent: 60,
      additionalPercent: null,
    })
  })

  it("reads the legacy seed shape { reductionPercent, appliesTo }", () => {
    expect(parseMultiProcedureRule({ reductionPercent: 50, appliesTo: "secondary" })).toEqual({
      primaryPercent: 100,
      secondaryPercent: 50,
      additionalPercent: null,
    })
    expect(parseMultiProcedureRule({ reductionPercent: 25 })).toEqual({
      primaryPercent: 100,
      secondaryPercent: 75,
      additionalPercent: null,
    })
  })

  it("refuses a legacy reduction that applies to something other than secondary procedures", () => {
    expect(parseMultiProcedureRule({ reductionPercent: 50, appliesTo: "all" })).toBeNull()
  })

  it.each([
    ["a percent above 100", { primaryPercent: 100, secondaryPercent: 150, additionalPercent: null }],
    ["a negative percent", { primaryPercent: 100, secondaryPercent: -5, additionalPercent: null }],
    ["a string percent", { primaryPercent: "100", secondaryPercent: 50, additionalPercent: null }],
    ["a bad additional percent", { primaryPercent: 100, secondaryPercent: 50, additionalPercent: 400 }],
    ["a primary percent with no secondary", { primaryPercent: 100 }],
    ["a reduction above 100", { reductionPercent: 120, appliesTo: "secondary" }],
  ])("returns null instead of pricing with %s", (_label, raw) => {
    expect(parseMultiProcedureRule(raw)).toBeNull()
  })

  it("round-trips through the stored JSON and the validator", () => {
    const rule = { primaryPercent: 100, secondaryPercent: 50, additionalPercent: 25 }
    expect(parseMultiProcedureRule(multiProcedureRuleToJson(rule))).toEqual(rule)
    expect(multiProcedureRuleSchema.parse(multiProcedureRuleToJson(rule))).toEqual(rule)
    expect(multiProcedureRuleToJson(null)).toEqual({})
    expect(parseMultiProcedureRule(multiProcedureRuleToJson(null))).toBeNull()
  })
})

describe("a rule that pays nothing for the primary procedure", () => {
  const zero = { primaryPercent: 0, secondaryPercent: 0, additionalPercent: null }

  it("is rejected by the server schema with a clear message", () => {
    const parsed = multiProcedureRuleSchema.safeParse(zero)
    expect(parsed.success).toBe(false)
    expect(JSON.stringify(parsed.error?.issues)).toMatch(/Primary percent must be above 0/)
    expect(multiProcedureRuleSchema.safeParse({ ...zero, secondaryPercent: 50 }).success).toBe(false)
    expect(
      multiProcedureRuleSchema.safeParse({ primaryPercent: 100, secondaryPercent: 0, additionalPercent: 0 })
        .success,
    ).toBe(true)
  })

  it("is refused by the form with a clear message", () => {
    expect(
      multiProcedureRuleFromForm({ primaryPercent: "0", secondaryPercent: "0", additionalPercent: "" }),
    ).toEqual({
      ok: false,
      error: "Primary percent must be above 0. Leave the rule blank if the contract has none",
    })
  })

  it("is never priced when one is already stored", () => {
    expect(parseMultiProcedureRule(zero)).toBeNull()
    expect(parseMultiProcedureRule({ primary: 0, secondary: 50 })).toBeNull()
  })
})

describe("multiProcedureRuleFromExtraction", () => {
  it("takes percents as they are", () => {
    expect(
      multiProcedureRuleFromExtraction({ primaryPercent: 100, secondaryPercent: 50, additionalPercent: 25 }),
    ).toEqual({ primaryPercent: 100, secondaryPercent: 50, additionalPercent: 25 })
    expect(
      multiProcedureRuleFromExtraction({ primaryPercent: 100, secondaryPercent: 50, additionalPercent: null }),
    ).toEqual({ primaryPercent: 100, secondaryPercent: 50, additionalPercent: null })
  })

  it("converts a rule the model returned as fractions", () => {
    expect(
      multiProcedureRuleFromExtraction({ primaryPercent: 1, secondaryPercent: 0.5, additionalPercent: 0.25 }),
    ).toEqual({ primaryPercent: 100, secondaryPercent: 50, additionalPercent: 25 })
    expect(
      multiProcedureRuleFromExtraction({ primaryPercent: 1, secondaryPercent: 0.335, additionalPercent: null }),
    ).toEqual({ primaryPercent: 100, secondaryPercent: 33.5, additionalPercent: null })
  })

  it.each([
    ["none", undefined],
    ["null", null],
    ["a mix of fraction and percent", { primaryPercent: 1, secondaryPercent: 50, additionalPercent: null }],
    ["a percent above 100", { primaryPercent: 100, secondaryPercent: 500, additionalPercent: null }],
    ["a negative percent", { primaryPercent: 100, secondaryPercent: -50, additionalPercent: null }],
    ["a zero primary", { primaryPercent: 0, secondaryPercent: 0.5, additionalPercent: null }],
    ["a missing secondary", { primaryPercent: 100 }],
  ])("returns no rule for %s", (_label, raw) => {
    expect(multiProcedureRuleFromExtraction(raw)).toBeNull()
  })

  it("an extraction with no rule clears the form", () => {
    expect(multiProcedureRuleToForm(multiProcedureRuleFromExtraction(undefined))).toEqual({
      primaryPercent: "",
      secondaryPercent: "",
      additionalPercent: "",
    })
  })
})

describe("multiProcedurePayable", () => {
  const r100_50 = { primaryPercent: 100, secondaryPercent: 50, additionalPercent: null }
  const r100_50_25 = { primaryPercent: 100, secondaryPercent: 50, additionalPercent: 25 }

  it("pays the highest rate alone when the contract has no rule", () => {
    expect(multiProcedurePayable([4000, 10000, 2000], null)).toBe(10000)
    expect(multiProcedurePayable([451], null)).toBe(451)
    expect(multiProcedurePayable([], null)).toBe(0)
  })

  it("ranks by rate, not by the order the codes were listed", () => {
    expect(multiProcedurePayable([4000, 10000], r100_50)).toBe(12000)
    expect(multiProcedurePayable([10000, 4000], r100_50)).toBe(12000)
  })

  it("pays third and later procedures at the secondary percent when no additional percent is set", () => {
    expect(multiProcedurePayable([10000, 4000, 2000, 1000], r100_50)).toBe(13500)
  })

  it("pays third and later procedures at the additional percent when set", () => {
    expect(multiProcedurePayable([10000, 4000, 2000, 1000], r100_50_25)).toBe(12750)
  })

  it("an additional percent of zero pays nothing past the second procedure", () => {
    expect(
      multiProcedurePayable([10000, 4000, 2000], { ...r100_50, additionalPercent: 0 }),
    ).toBe(12000)
  })

  it("a single rated procedure is paid at the primary percent", () => {
    expect(multiProcedurePayable([451], r100_50)).toBe(451)
    expect(
      multiProcedurePayable([1000], { primaryPercent: 90, secondaryPercent: 50, additionalPercent: null }),
    ).toBe(900)
  })

  it("rounds each line to the cent", () => {
    expect(
      multiProcedurePayable([100.1, 33.33], {
        primaryPercent: 100,
        secondaryPercent: 33.3,
        additionalPercent: null,
      }),
    ).toBe(111.2)
  })

  it("ignores zero, negative and non-finite rates", () => {
    expect(multiProcedurePayable([0, -5, Number.NaN, 300], r100_50)).toBe(300)
  })
})

describe("multi-procedure rule form", () => {
  it("all blank is no rule", () => {
    expect(
      multiProcedureRuleFromForm({ primaryPercent: "", secondaryPercent: " ", additionalPercent: "" }),
    ).toEqual({ ok: true, rule: null })
  })

  it("a blank additional percent is stored as null", () => {
    expect(
      multiProcedureRuleFromForm({ primaryPercent: "100", secondaryPercent: "50", additionalPercent: "" }),
    ).toEqual({
      ok: true,
      rule: { primaryPercent: 100, secondaryPercent: 50, additionalPercent: null },
    })
  })

  it("refuses a half-filled or out-of-range rule", () => {
    expect(
      multiProcedureRuleFromForm({ primaryPercent: "100", secondaryPercent: "", additionalPercent: "" }).ok,
    ).toBe(false)
    expect(
      multiProcedureRuleFromForm({ primaryPercent: "", secondaryPercent: "", additionalPercent: "25" }).ok,
    ).toBe(false)
    expect(
      multiProcedureRuleFromForm({ primaryPercent: "100", secondaryPercent: "500", additionalPercent: "" }).ok,
    ).toBe(false)
    expect(
      multiProcedureRuleFromForm({ primaryPercent: "100", secondaryPercent: "50", additionalPercent: "abc" }).ok,
    ).toBe(false)
  })

  it("round-trips a rule through the form", () => {
    const rule = { primaryPercent: 100, secondaryPercent: 50, additionalPercent: 25 }
    expect(multiProcedureRuleFromForm(multiProcedureRuleToForm(rule))).toEqual({ ok: true, rule })
    expect(multiProcedureRuleFromForm(multiProcedureRuleToForm(null))).toEqual({ ok: true, rule: null })
  })

  it("compares and formats rules", () => {
    const rule = { primaryPercent: 100, secondaryPercent: 50, additionalPercent: null }
    expect(sameMultiProcedureRule(rule, { ...rule })).toBe(true)
    expect(sameMultiProcedureRule(rule, null)).toBe(false)
    expect(sameMultiProcedureRule(null, null)).toBe(true)
    expect(sameMultiProcedureRule(rule, { ...rule, additionalPercent: 25 })).toBe(false)
    expect(formatMultiProcedureRule(null)).toBe("Not set")
    expect(formatMultiProcedureRule(rule)).toBe("100% / 50%")
    expect(formatMultiProcedureRule({ ...rule, additionalPercent: 25 })).toBe("100% / 50% / 25%")
  })
})
