import { describe, it, expect } from "vitest"
import {
  buildEquipmentContributionSchedule,
  extractedEvaluationPeriod,
  extractedTermScope,
  isEquipmentContributionTerm,
  isPlaceholderTermName,
  mapExtractedTermType,
  prepareExtractedTerms,
  sanitizeExtractedTerms,
  resolveScopeLabel,
  scopeLabelCandidateGroups,
  scopeLabelCandidates,
  stripScopeLabelFiller,
} from "@/lib/ai/extracted-terms"
import { sanitizeCachedExtraction } from "@/lib/ai/sanitize-extracted-contract"
import {
  findContractWarnings,
  findTermScopeWarnings,
} from "@/lib/ai/cross-field-warnings"
import type { ExtractedContractData } from "@/lib/ai/schemas"
import {
  createTermSchema,
  termFormSchemaWithTierCheck,
} from "@/lib/validators/contract-terms"
import { extractPendingTerms } from "@/lib/contracts/pending-extract"
import { normalizeAIRebateValueChecked } from "@/lib/contracts/rebate-value-normalize"

const strykerFlexTerm = {
  termName: "Semi-Annual Equipment Contribution Schedule",
  termType: "tie_in_equipment_contribution",
  appliesTo: "all_products",
  paymentTiming: "semi_annual",
  tiers: [
    { tierNumber: 1, tierName: "Periods 1-2", rebateType: "equipment_contribution", rebateValue: 164366.05 },
    { tierNumber: 2, tierName: "Periods 3-4", rebateType: "equipment_contribution", rebateValue: 212886.07 },
    { tierNumber: 3, tierName: "Periods 5-6", rebateType: "equipment_contribution", rebateValue: 271673.58 },
    { tierNumber: 4, tierName: "Periods 7-8", rebateType: "equipment_contribution", rebateValue: 298506.38 },
    { tierNumber: 5, tierName: "Periods 9-10", rebateType: "equipment_contribution", rebateValue: 315758.14 },
    { tierNumber: 6, tierName: "Periods 11-12", rebateType: "equipment_contribution", rebateValue: 321835.04 },
    { tierNumber: 7, tierName: "Periods 13-14", rebateType: "equipment_contribution", rebateValue: 335967.63 },
  ],
}

const rosaTerm = {
  termName: "ROSA Equipment Quarterly Payment",
  termType: "capital_payment",
  appliesTo: "all_products",
  paymentTiming: "quarterly",
  tiers: [
    { tierNumber: 1, tierName: "Year 1 Quarterly Payment", rebateType: "fixed_payment", rebateValue: 37009 },
    { tierNumber: 2, tierName: "Year 2 Quarterly Payment", rebateType: "fixed_payment", rebateValue: 37009 },
    { tierNumber: 3, tierName: "Year 3 Quarterly Payment", rebateType: "fixed_payment", rebateValue: 47007 },
    { tierNumber: 4, tierName: "Remaining Quarters Payment", rebateType: "fixed_payment", rebateValue: 52003 },
  ],
}

describe("isPlaceholderTermName", () => {
  it.each([
    "No terms visible in current pages",
    "No rebate terms found",
    "No terms",
    "No rebate terms",
    "No tiers specified",
    "Not specified",
    "Terms not visible in current pages",
    "Rebate terms not found",
    "N/A",
    "n/a",
    "Unknown",
    "null",
    "",
    "   ",
    "TBD",
    "Unable to extract terms from scanned pages",
    "Terms could not be determined",
    "Unknown term",
  ])("flags %j", (name) => {
    expect(isPlaceholderTermName(name)).toBe(true)
  })

  it.each([
    "Merit Rebate",
    "Distal Extremities Product Rebate",
    "Qualified Annual Spend Rebate - General Categories",
    "No-charge instrument schedule",
    "Rebate on items not included in the carve-out",
    "Unknown Vendor Growth Rebate",
    "Null Balance True-Up",
    "Notable Volume Rebate",
    "No Minimum Rebate",
    "No Charge Rebate",
    "No Growth Rebate",
    "No Threshold Tier",
    "No Cap Rebates",
  ])("keeps %j", (name) => {
    expect(isPlaceholderTermName(name)).toBe(false)
  })
})

describe("sanitizeExtractedTerms", () => {
  it("drops the MAKO placeholder that became a real 15% term", () => {
    const { terms, dropped } = sanitizeExtractedTerms([
      { termName: "No terms visible in current pages", termType: "null", tiers: [] },
    ])
    expect(terms).toEqual([])
    expect(dropped).toEqual([
      { termName: "No terms visible in current pages", termType: "null", reason: "placeholder_name" },
    ])
  })

  it("drops a term whose type is unknown and has no tiers, whatever its name", () => {
    const { terms, dropped } = sanitizeExtractedTerms([
      { termName: "Performance Commitment", termType: "null", tiers: [] },
      { termName: "Spend Rebate", termType: "spend_rebate", tiers: [] },
      { termName: "Legacy", termType: "mystery", tiers: [{ tierNumber: 1, rebateValue: 2 }] },
    ])
    expect(terms.map((t) => t.termName)).toEqual(["Spend Rebate", "Legacy"])
    expect(dropped).toEqual([
      { termName: "Performance Commitment", termType: "null", reason: "unknown_type_without_tiers" },
    ])
  })

  it("cleans a cached extraction and leaves a clean one untouched", () => {
    const dirty = {
      contractName: "MAKO",
      terms: [{ termName: "N/A", termType: "null", tiers: [] }],
    }
    expect(sanitizeCachedExtraction(dirty)).toEqual({ contractName: "MAKO", terms: [] })
    const clean = { contractName: "X", terms: [{ termName: "A", termType: "spend_rebate", tiers: [] }] }
    expect(sanitizeCachedExtraction(clean)).toBe(clean)
    expect(sanitizeCachedExtraction(null)).toBeNull()
  })
})

describe("mapExtractedTermType", () => {
  it("maps known types and the growth alias, and never guesses", () => {
    expect(mapExtractedTermType("spend_rebate")).toBe("spend_rebate")
    expect(mapExtractedTermType("Volume Rebate")).toBe("volume_rebate")
    expect(mapExtractedTermType("growth_rebate")).toBe("spend_rebate")
    expect(mapExtractedTermType("null")).toBeNull()
    expect(mapExtractedTermType("tie_in_equipment_contribution")).toBeNull()
    expect(mapExtractedTermType(undefined)).toBeNull()
  })

  it("sorts terms into rebate, equipment and unknown without defaulting to spend_rebate", () => {
    const prepared = prepareExtractedTerms([
      { termName: "Spend", termType: "spend_rebate", tiers: [] },
      strykerFlexTerm,
      { termName: "Maintenance", termType: "periodic_maintenance", tiers: [{ tierNumber: 1, rebateValue: 500 }] },
      { termName: "Not specified", termType: "spend_rebate", tiers: [] },
    ])
    expect(prepared.rebateTerms.map((t) => [t.termName, t.mappedTermType])).toEqual([
      ["Spend", "spend_rebate"],
    ])
    expect(prepared.equipmentTerms.map((t) => t.termName)).toEqual([strykerFlexTerm.termName])
    expect(prepared.unknownTypeTerms.map((t) => t.termName)).toEqual(["Maintenance"])
    expect(prepared.dropped.map((d) => d.termName)).toEqual(["Not specified"])
  })
})

describe("extractedTermScope", () => {
  it("keeps the Arthrex Distal Extremities scope instead of all products", () => {
    expect(extractedTermScope("Distal Extremities")).toEqual({
      appliesTo: "specific_category",
      scopeLabel: "Distal Extremities",
    })
  })

  it("treats missing and all-products spellings as all products", () => {
    for (const v of [undefined, null, "", "all_products", "All Products", "all", "N/A"]) {
      expect(extractedTermScope(v)).toEqual({ appliesTo: "all_products", scopeLabel: null })
    }
    expect(extractedTermScope("specific_items").appliesTo).toBe("specific_items")
    expect(extractedTermScope("specific_category")).toEqual({
      appliesTo: "specific_category",
      scopeLabel: null,
    })
  })

  it("reads an all-products phrase as all products, with the vendor's own name allowed", () => {
    const all = { appliesTo: "all_products", scopeLabel: null }
    expect(extractedTermScope("All Stryker products", { vendorName: "Stryker" })).toEqual(all)
    expect(extractedTermScope("all products purchased")).toEqual(all)
    expect(extractedTermScope("All eligible purchases under this Agreement")).toEqual(all)
    expect(
      extractedTermScope("All Smith & Nephew Inc. products", { vendorName: "SMITH & NEPHEW INC" }),
    ).toEqual(all)
    expect(extractedTermScope("All spend")).toEqual(all)
  })

  it("keeps a category that happens to start with all", () => {
    expect(extractedTermScope("All Sports Medicine products", { vendorName: "Arthrex" })).toEqual({
      appliesTo: "specific_category",
      scopeLabel: "All Sports Medicine products",
    })
    expect(extractedTermScope("All Stryker products").appliesTo).toBe("specific_category")
    expect(extractedTermScope("Allograft").appliesTo).toBe("specific_category")
  })

  it("offers the whole label first, then its parts", () => {
    expect(scopeLabelCandidates("Shaver, Pump and RF")).toEqual([
      "Shaver, Pump and RF",
      "Shaver",
      "Pump",
      "RF",
    ])
  })

  it("strips filler and the vendor's name from the ends of a scope label", () => {
    expect(stripScopeLabelFiller("All Sports Medicine products")).toBe("Sports Medicine")
    expect(stripScopeLabelFiller("All Arthrex Sports Medicine products", { vendorName: "Arthrex, Inc." })).toBe(
      "Sports Medicine",
    )
    expect(stripScopeLabelFiller("Sports Medicine products purchased under this Agreement")).toBe(
      "Sports Medicine",
    )
    expect(stripScopeLabelFiller("the Trauma & Extremities product line items")).toBe(
      "Trauma & Extremities product line",
    )
    expect(stripScopeLabelFiller("All eligible Biologics (allograft) purchases.")).toBe("Biologics (allograft)")
  })

  it("leaves the inside of a label alone and keeps words that name a category", () => {
    expect(stripScopeLabelFiller("Bone and Joint")).toBe("Bone and Joint")
    expect(stripScopeLabelFiller("Total Joint products")).toBe("Total Joint")
    expect(stripScopeLabelFiller("All Total Joint products")).toBe("Total Joint")
    expect(stripScopeLabelFiller("Net Wound Care spend")).toBe("Net Wound Care")
    expect(stripScopeLabelFiller("Stryker Spine")).toBe("Stryker Spine")
    expect(stripScopeLabelFiller("Stryker Spine", { vendorName: "Stryker" })).toBe("Spine")
    expect(stripScopeLabelFiller("All products")).toBe("")
  })

  it("tries the whole label, then the stripped label, then the parts", () => {
    expect(scopeLabelCandidateGroups("All Sports Medicine products")).toEqual([
      ["All Sports Medicine products"],
      ["Sports Medicine"],
    ])
    expect(scopeLabelCandidateGroups("Sports Medicine")).toEqual([["Sports Medicine"]])
    expect(scopeLabelCandidateGroups("All Shaver, Pump and RF products")).toEqual([
      ["All Shaver, Pump and RF products"],
      ["Shaver, Pump and RF"],
      ["All Shaver", "Shaver", "Pump", "RF products", "RF"],
    ])
    expect(scopeLabelCandidateGroups("   ")).toEqual([])
    expect(scopeLabelCandidates("All Sports Medicine products")).toEqual([
      "All Sports Medicine products",
      "Sports Medicine",
    ])
  })

  it("resolves \"All Sports Medicine products\" to the Sports Medicine category", async () => {
    const categories = new Map([
      ["sports medicine", "Sports Medicine"],
      ["shaver", "Shaver"],
      ["rf", "RF"],
    ])
    const tried: string[] = []
    const lookup = async (candidate: string) => {
      tried.push(candidate)
      return categories.get(candidate.toLowerCase()) ?? null
    }
    expect(await resolveScopeLabel("All Sports Medicine products", lookup, { vendorName: "Arthrex" })).toEqual([
      "Sports Medicine",
    ])
    expect(tried).toEqual(["All Sports Medicine products", "Sports Medicine"])
    expect(await resolveScopeLabel("Sports Medicine", lookup)).toEqual(["Sports Medicine"])
    expect(await resolveScopeLabel("All Arthrex Sports Medicine purchases", lookup, { vendorName: "Arthrex" })).toEqual([
      "Sports Medicine",
    ])
    expect(await resolveScopeLabel("All Arthrex Sports Medicine purchases", lookup)).toEqual([])
    expect(await resolveScopeLabel("All Shaver, Pump and RF products", lookup)).toEqual(["Shaver", "RF"])
    expect(await resolveScopeLabel("All Cardiology products", lookup)).toEqual([])
  })

  it("stops at the whole label when it is a category, even if a stripped form is one too", async () => {
    const lookup = async (candidate: string) =>
      ({ "all access ports": "All Access Ports", "access ports": "Access Ports" })[candidate.toLowerCase()] ?? null
    expect(await resolveScopeLabel("All Access Ports", lookup)).toEqual(["All Access Ports"])
  })

  it("reads the evaluation period from either extraction shape", () => {
    expect(extractedEvaluationPeriod({ evaluationPeriod: "quarterly" })).toBe("quarterly")
    expect(extractedEvaluationPeriod({ performancePeriod: "semi_annual" })).toBe("semi_annual")
    expect(extractedEvaluationPeriod({ evaluationPeriod: "weekly" })).toBeNull()
  })
})

describe("equipment contribution schedules", () => {
  it("recognizes the shapes the extractor has returned", () => {
    expect(isEquipmentContributionTerm(strykerFlexTerm)).toBe(true)
    expect(isEquipmentContributionTerm(rosaTerm)).toBe(true)
    expect(
      isEquipmentContributionTerm({
        termName: "Equipment Contribution Schedule - Semi-Annual Periods",
        termType: "other",
        tiers: [{ tierNumber: 1, rebateType: "fixed", rebateValue: 164366.05 }],
      }),
    ).toBe(true)
    expect(
      isEquipmentContributionTerm({
        termName: "Equipment Contribution Schedule Rebate",
        termType: "spend_rebate",
        tiers: [{ tierNumber: 1, rebateType: "percent_of_spend", rebateValue: 3 }],
      }),
    ).toBe(false)
  })

  it("does not turn a rebate into a capital schedule because of a tier type or a schedule in the name", () => {
    expect(
      isEquipmentContributionTerm({
        termName: "Prompt Payment Rebate",
        termType: "payment_rebate",
        tiers: [{ tierNumber: 1, rebateType: "fixed_payment", rebateValue: 5000 }],
      }),
    ).toBe(false)
    expect(
      isEquipmentContributionTerm({
        termName: "Quarterly Rebate Payment Schedule",
        termType: "rebate_schedule",
        tiers: [{ tierNumber: 1, rebateType: "fixed_payment", rebateValue: 5000 }],
      }),
    ).toBe(false)
    expect(
      isEquipmentContributionTerm({
        termName: "Volume Rebate",
        termType: "volume_rebate",
        tiers: [{ tierNumber: 1, rebateType: "equipment_contribution", rebateValue: 5000 }],
      }),
    ).toBe(false)
    const prepared = prepareExtractedTerms([
      {
        termName: "Prompt Payment Rebate",
        termType: "payment_rebate",
        tiers: [{ tierNumber: 1, rebateType: "fixed_payment", rebateValue: 5000 }],
      },
      {
        termName: "Quarterly Rebate Payment Schedule",
        termType: "rebate_schedule",
        tiers: [{ tierNumber: 1, rebateType: "fixed_payment", rebateValue: 5000 }],
      },
    ])
    expect(prepared.equipmentTerms).toEqual([])
    expect(prepared.rebateTerms.map((t) => t.termName)).toEqual(["Prompt Payment Rebate"])
    expect(prepared.unknownTypeTerms.map((t) => t.termName)).toEqual([
      "Quarterly Rebate Payment Schedule",
    ])
  })

  it("still reads an unknown-type schedule that names equipment or capital", () => {
    expect(
      isEquipmentContributionTerm({
        termName: "Capital Equipment Payment Schedule",
        termType: "schedule",
        tiers: [{ tierNumber: 1, rebateType: "fixed_payment", rebateValue: 37009 }],
      }),
    ).toBe(true)
  })

  it("expands Stryker Flex into 14 escalating semi-annual amounts that total the equipment cost", () => {
    const schedule = buildEquipmentContributionSchedule({
      term: strykerFlexTerm,
      paymentCadence: "semi_annual",
      termMonths: 84,
      capitalCost: 3841985.78,
    })
    expect(schedule?.cadence).toBe("semi_annual")
    expect(schedule?.rows).toHaveLength(14)
    expect(schedule?.rows[0]).toEqual({ periodNumber: 1, amortizationDue: 164366.05 })
    expect(schedule?.rows[1]).toEqual({ periodNumber: 2, amortizationDue: 164366.05 })
    expect(schedule?.rows[13]).toEqual({ periodNumber: 14, amortizationDue: 335967.63 })
    expect(schedule?.total).toBe(3841985.78)
    expect(schedule?.warnings).toEqual([])
  })

  it("expands year-based steps and a remaining step, and flags a total that differs from the cost", () => {
    const schedule = buildEquipmentContributionSchedule({
      term: rosaTerm,
      paymentCadence: "quarterly",
      termMonths: 60,
      capitalCost: 785195,
    })
    expect(schedule?.rows).toHaveLength(20)
    expect(schedule?.rows[8]).toEqual({ periodNumber: 9, amortizationDue: 47007 })
    expect(schedule?.rows[19]).toEqual({ periodNumber: 20, amortizationDue: 52003 })
    expect(schedule?.total).toBe(900124)
    expect(schedule?.warnings).toHaveLength(1)
    expect(schedule?.warnings[0]).toContain("$900,124.00")
    expect(schedule?.warnings[0]).toContain("$785,195.00")
  })

  it("spreads unnamed steps over the term and says so", () => {
    const schedule = buildEquipmentContributionSchedule({
      term: {
        termName: "MAKO installments",
        termType: "capital_payment",
        tiers: [80029, 100000, 120000, 140000, 160000, 183266].map((v, i) => ({
          tierNumber: i + 1,
          rebateValue: v,
        })),
      },
      paymentCadence: "annual",
      termMonths: 72,
    })
    expect(schedule?.rows.map((r) => r.amortizationDue)).toEqual([
      80029, 100000, 120000, 140000, 160000, 183266,
    ])
    expect(schedule?.warnings[0]).toContain("name no periods")
  })

  it("returns nothing when the term carries no amounts", () => {
    expect(
      buildEquipmentContributionSchedule({
        term: { termName: "Equipment", termType: "capital_payment", tiers: [] },
      }),
    ).toBeNull()
  })
})

describe("never silently zeroing a rebate value", () => {
  it("reports the value it could not store as a percentage", () => {
    expect(normalizeAIRebateValueChecked("percent_of_spend", 3)).toEqual({ value: 0.03, rejected: null, subOnePercent: null })
    expect(normalizeAIRebateValueChecked("percent_of_spend", 1)).toEqual({ value: 0.01, rejected: null, subOnePercent: null })
    expect(normalizeAIRebateValueChecked("percent_of_spend", 0.05)).toEqual({ value: 0.0005, rejected: null, subOnePercent: 0.05 })
    expect(normalizeAIRebateValueChecked("percent_of_spend", 164366.05)).toEqual({
      value: 0,
      rejected: 164366.05,
      subOnePercent: null,
    })
    expect(normalizeAIRebateValueChecked("fixed_rebate", 30000)).toEqual({ value: 30000, rejected: null, subOnePercent: null })
  })
})

function extraction(terms: unknown[], extra: Partial<ExtractedContractData> = {}) {
  return {
    contractName: "C",
    vendorName: "V",
    contractType: "usage",
    effectiveDate: "2024-01-01",
    expirationDate: "2024-12-31",
    terms,
    ...extra,
  } as ExtractedContractData
}

describe("sub-1% rebate review warning", () => {
  it("flags a 0.5 percent tier even when the AI names the type loosely", () => {
    const data = extraction([
      {
        termName: "Annual Spend Rebate",
        termType: "spend_rebate",
        appliesTo: "all_products",
        tiers: [
          { tierNumber: 1, spendMin: 0, rebateType: "percentage", rebateValue: 0.5 },
          { tierNumber: 2, spendMin: 250000, rebateType: "percent_of_spend", rebateValue: 1 },
        ],
      },
    ])
    const lines = findContractWarnings(data).filter((w) => w.message.includes("under 1%"))
    expect(lines).toHaveLength(1)
    expect(lines[0]!.message).toContain('"Annual Spend Rebate" tier 1 rate read as 0.5%')
  })

  it("does not flag a fixed-dollar tier or a flat-period term's tier", () => {
    const data = extraction([
      {
        termName: "Spend Bonus",
        termType: "spend_rebate",
        appliesTo: "all_products",
        tiers: [{ tierNumber: 1, spendMin: 0, rebateType: "fixed_rebate", rebateValue: 0.5 }],
      },
      {
        termName: "Share Bonus",
        termType: "market_share",
        appliesTo: "all_products",
        tiers: [{ tierNumber: 1, spendMin: 60, rebateType: "percent_of_spend", rebateValue: 0.5 }],
      },
    ])
    expect(findContractWarnings(data).filter((w) => w.message.includes("under 1%"))).toEqual([])
  })
})

describe("review warnings", () => {
  const arthrex = extraction(
    [
      {
        termName: "Qualified Annual Spend Rebate - General Categories",
        termType: "spend_rebate",
        appliesTo: "all_products",
        tiers: [{ tierNumber: 1, spendMin: 5300000, rebateType: "percent_of_spend", rebateValue: 3 }],
      },
      {
        termName: "Distal Extremities Product Rebate",
        termType: "spend_rebate",
        appliesTo: "Distal Extremities",
        tiers: [{ tierNumber: 1, spendMin: 825000, rebateType: "percent_of_spend", rebateValue: 2 }],
      },
    ],
    { productCategories: ["Sports Shoulder", "Distal Extremities"] },
  )

  it("warns when a term saved as all products was extracted with a narrower scope", () => {
    const warnings = findContractWarnings(arthrex, {
      finalTerms: [
        {
          termName: "Qualified Annual Spend Rebate - General Categories",
          appliesTo: "all_products",
          extractedAppliesTo: "all_products",
        },
        {
          termName: "Distal Extremities Product Rebate",
          appliesTo: "all_products",
          extractedAppliesTo: "Distal Extremities",
        },
      ],
    })
    const scope = warnings.filter((w) => w.path[2] === "appliesTo")
    expect(scope).toHaveLength(1)
    expect(scope[0]?.message).toContain('"Distal Extremities Product Rebate" is set to All Products')
    expect(scope[0]?.message).toContain('limits it to "Distal Extremities"')
  })

  it("warns on a category word in the name when the extractor missed the scope", () => {
    const warnings = findTermScopeWarnings({
      terms: [
        { termName: "General Rebate", appliesTo: "all_products" },
        { termName: "Distal Extremities Rebate", appliesTo: "all_products" },
      ],
      categories: ["Distal Extremities", "General Products"],
    })
    expect(warnings).toHaveLength(1)
    expect(warnings[0]?.message).toContain('mentions "Distal Extremities"')
  })

  it("stays quiet for a single term, a scoped term, or a generic word", () => {
    expect(
      findTermScopeWarnings({
        terms: [{ termName: "Distal Extremities Rebate", appliesTo: "all_products" }],
        categories: ["Distal Extremities"],
      }),
    ).toEqual([])
    expect(
      findTermScopeWarnings({
        terms: [
          { termName: "General Rebate", appliesTo: "all_products" },
          { termName: "Distal Extremities Rebate", appliesTo: "specific_category" },
        ],
        categories: ["Distal Extremities", "General Products"],
      }),
    ).toEqual([])
    expect(findContractWarnings(arthrex).filter((w) => w.path[2] === "appliesTo")).toEqual([])
  })

  it("explains an equipment schedule, an unknown type and an impossible percentage", () => {
    const warnings = findContractWarnings(
      extraction(
        [
          strykerFlexTerm,
          { termName: "Maintenance", termType: "periodic_maintenance", tiers: [{ tierNumber: 1, rebateValue: 5 }] },
          {
            termName: "Spend",
            termType: "spend_rebate",
            tiers: [{ tierNumber: 1, rebateType: "percent_of_spend", rebateValue: 250000 }],
          },
          { termName: "No terms visible in current pages", termType: "null", tiers: [] },
        ],
        { contractType: "tie_in", capitalCost: 3841985.78, termMonths: 84, paymentCadence: "semi_annual" },
      ),
    ).map((w) => w.message)
    expect(warnings.some((m) => m.includes("14 scheduled amounts go to the capital schedule"))).toBe(true)
    expect(warnings.some((m) => m.includes('"Maintenance" has the unrecognized type'))).toBe(true)
    expect(warnings.some((m) => m.includes("250,000 is not a valid percentage"))).toBe(true)
    expect(warnings.some((m) => m.includes("is a placeholder"))).toBe(true)
  })
})

describe("server-side guards", () => {
  const baseTerm = {
    contractId: "c-1",
    termName: "Merit Rebate",
    effectiveStart: "2024-01-01",
    effectiveEnd: "2024-12-31",
  }

  it("rejects placeholder term names in createTermSchema", () => {
    expect(createTermSchema.safeParse(baseTerm).success).toBe(true)
    for (const termName of ["No terms visible in current pages", "N/A", "Not specified", "unknown"]) {
      const res = createTermSchema.safeParse({ ...baseTerm, termName })
      expect(res.success).toBe(false)
    }
  })

  it("blocks a category-scoped term that has no category on contract create", () => {
    const form = { ...baseTerm, appliesTo: "specific_category", tiers: [] }
    const blocked = termFormSchemaWithTierCheck.safeParse(form)
    expect(blocked.success).toBe(false)
    expect(JSON.stringify(blocked.error?.issues)).toContain("no category is chosen")
    expect(
      termFormSchemaWithTierCheck.safeParse({ ...form, scopedCategoryIds: ["cat-1"] }).success,
    ).toBe(true)
    expect(
      termFormSchemaWithTierCheck.safeParse({ ...form, termType: "market_share" }).success,
    ).toBe(true)
    expect(
      termFormSchemaWithTierCheck.safeParse({ ...form, appliesTo: "all_products" }).success,
    ).toBe(true)
  })

  it("skips placeholder and unknown-type terms in a pending submission and keeps a real scope", () => {
    const terms = extractPendingTerms([
      { termName: "No terms visible in current pages", termType: "null", tiers: [] },
      { termName: "Mystery", termType: "something_else", tiers: [] },
      { termName: "Growth", termType: "growth_rebate", tiers: [] },
      { termName: "Distal", termType: "spend_rebate", appliesTo: "Distal Extremities", tiers: [] },
      { termName: "Plain", termType: "spend_rebate", tiers: [] },
    ])
    expect(terms.map((t) => [t.termName, t.termType, t.appliesTo])).toEqual([
      ["Growth", "spend_rebate", "all_products"],
      ["Distal", "spend_rebate", "specific_category"],
      ["Plain", "spend_rebate", "all_products"],
    ])
  })
})
