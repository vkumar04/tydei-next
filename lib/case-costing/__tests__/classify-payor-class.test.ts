import { describe, it, expect } from "vitest"
import {
  classifyPayorClass,
  normalizeImportedPayorClass,
} from "@/lib/case-costing/payor-mix"

describe("classifyPayorClass", () => {
  it("returns null for blank/missing input", () => {
    expect(classifyPayorClass(null)).toBeNull()
    expect(classifyPayorClass(undefined)).toBeNull()
    expect(classifyPayorClass("")).toBeNull()
    expect(classifyPayorClass("   ")).toBeNull()
  })

  it("keeps the original seed tokens working", () => {
    expect(classifyPayorClass("commercial")).toBe("commercial")
    expect(classifyPayorClass("blue_cross")).toBe("commercial")
    expect(classifyPayorClass("aetna")).toBe("commercial")
    expect(classifyPayorClass("united")).toBe("commercial")
    expect(classifyPayorClass("medicare")).toBe("medicare")
    expect(classifyPayorClass("medicaid")).toBe("medicaid")
    expect(classifyPayorClass("private")).toBe("private")
    expect(classifyPayorClass("workers_comp")).toBe("workers_comp")
  })

  it("buckets real-world commercial carrier names", () => {
    expect(classifyPayorClass("Anthem BCBS")).toBe("commercial")
    expect(classifyPayorClass("Blue Cross Blue Shield")).toBe("commercial")
    expect(classifyPayorClass("UnitedHealthcare")).toBe("commercial")
    expect(classifyPayorClass("UHC")).toBe("commercial")
    expect(classifyPayorClass("Cigna PPO")).toBe("commercial")
    expect(classifyPayorClass("Humana")).toBe("commercial")
    expect(classifyPayorClass("Aetna Choice POS II")).toBe("commercial")
    expect(classifyPayorClass("Commercial HMO")).toBe("commercial")
  })

  it("classifies Medicare Advantage as medicare (not commercial)", () => {
    expect(classifyPayorClass("Medicare Advantage")).toBe("medicare")
    expect(classifyPayorClass("Aetna Medicare Advantage")).toBe("medicare")
    expect(classifyPayorClass("Traditional Medicare")).toBe("medicare")
  })

  it("classifies Medicaid (incl. managed Medicaid) before medicare/commercial", () => {
    expect(classifyPayorClass("Medicaid")).toBe("medicaid")
    expect(classifyPayorClass("Managed Medicaid")).toBe("medicaid")
  })

  it("buckets workers' comp variants", () => {
    expect(classifyPayorClass("Workers Comp")).toBe("workers_comp")
    expect(classifyPayorClass("Workers' Compensation")).toBe("workers_comp")
    expect(classifyPayorClass("Work Comp")).toBe("workers_comp")
    expect(classifyPayorClass("WC")).toBe("workers_comp")
  })

  it("buckets self-pay / private-pay as private", () => {
    expect(classifyPayorClass("Self-Pay")).toBe("private")
    expect(classifyPayorClass("Self Pay")).toBe("private")
    expect(classifyPayorClass("Private Pay")).toBe("private")
    expect(classifyPayorClass("Cash")).toBe("private")
  })

  it("falls back to other for unrecognized non-empty strings", () => {
    expect(classifyPayorClass("Tricare")).toBe("other")
    expect(classifyPayorClass("Some Unknown Plan XYZ")).toBe("other")
  })

  it("treats placeholder payor values as unknown", () => {
    for (const raw of ["Unknown", "N/A", "none", " - ", "NULL"]) {
      expect(classifyPayorClass(raw)).toBeNull()
    }
  })
})

describe("normalizeImportedPayorClass", () => {
  it("keeps a real payor value, trimmed", () => {
    expect(normalizeImportedPayorClass("  Aetna PPO ")).toBe("Aetna PPO")
  })

  it("stores nothing when the file has no payor", () => {
    expect(normalizeImportedPayorClass(undefined)).toBeNull()
    expect(normalizeImportedPayorClass(null)).toBeNull()
    expect(normalizeImportedPayorClass("   ")).toBeNull()
    expect(normalizeImportedPayorClass("unknown")).toBeNull()
  })

  it("matches placeholder tokens on normalised text", () => {
    for (const raw of [
      "  Unknown   Payor ",
      "TBD",
      "Not Available",
      "not\tprovided",
    ]) {
      expect(normalizeImportedPayorClass(raw)).toBeNull()
    }
  })

  it("does not swallow real payors that contain a placeholder word", () => {
    expect(normalizeImportedPayorClass("Self Pay")).toBe("Self Pay")
    expect(normalizeImportedPayorClass("Unknown Plan XYZ")).toBe("Unknown Plan XYZ")
    expect(normalizeImportedPayorClass("NA Health Partners")).toBe("NA Health Partners")
    expect(classifyPayorClass("Self Pay")).toBe("private")
    expect(normalizeImportedPayorClass("Self Pay Unknown")).toBe("Self Pay Unknown")
    expect(classifyPayorClass("Self Pay  Unknown")).toBe("private")
  })
})

describe("classifyPayorClass real-world spellings", () => {
  it.each([
    ["Worker's Comp", "workers_comp"],
    ["Worker\u2019s Comp", "workers_comp"],
    ["Workers Compensation", "workers_comp"],
    ["Workers' Compensation", "workers_comp"],
    ["Workmen's Compensation", "workers_comp"],
    ["Workmans Comp", "workers_comp"],
    ["Work Comp", "workers_comp"],
    ["W/C", "workers_comp"],
    ["WC", "workers_comp"],
    ["WC - Travelers", "workers_comp"],
    ["Labor & Industries", "workers_comp"],
    ["Private Insurance", "commercial"],
    ["Private Payer", "commercial"],
    ["Commercial Insurance", "commercial"],
    ["Commercial Ins", "commercial"],
    ["Comm", "commercial"],
    ["PPO", "commercial"],
    ["HMO", "commercial"],
    ["EPO", "commercial"],
    ["Managed Care", "commercial"],
    ["Group Health", "commercial"],
    ["Self-Insured Employer", "commercial"],
    ["BC/BS", "commercial"],
    ["BCBS PPO", "commercial"],
    ["Blue Shield", "commercial"],
    ["Kaiser Permanente", "commercial"],
    ["United Health Care", "commercial"],
    ["Health Net", "commercial"],
    ["Aetna Better Health", "medicaid"],
    ["Aetna Better Health of Virginia", "medicaid"],
    ["UnitedHealthcare Community Plan", "medicaid"],
    ["Anthem HealthKeepers Plus", "medicaid"],
    ["Healthy Blue", "medicaid"],
    ["Molina Healthcare", "medicaid"],
    ["Amerigroup", "medicaid"],
    ["CareSource", "medicaid"],
    ["Medi-Cal", "medicaid"],
    ["MassHealth", "medicaid"],
    ["MCD", "medicaid"],
    ["MCD HMO", "medicaid"],
    ["Medicaid HMO", "medicaid"],
    ["MCR", "medicare"],
    ["MCR HMO", "medicare"],
    ["MA", "other"],
    ["MA HMO", "medicare"],
    ["MA PFFS", "medicare"],
    ["MAPD", "medicare"],
    ["MA PPO", "medicare"],
    ["Humana Gold Plus", "medicare"],
    ["Molina Medicare", "medicare"],
    ["Self", "private"],
    ["SelfPay", "private"],
    ["Cash Pay", "private"],
    ["Patient Pay", "private"],
    ["No Insurance", "private"],
    ["Private", "private"],
    ["Private Pay", "private"],
    ["Tricare", "other"],
    ["VA", "other"],
    ["Auto Liability", "other"],
    ["Deposit", "other"],
    ["Disposable", "other"],
  ] as const)("%s → %s", (raw, expected) => {
    expect(classifyPayorClass(raw)).toBe(expected)
  })

  it("matches whole words, not substrings", () => {
    expect(classifyPayorClass("Depot")).toBe("other")
    expect(classifyPayorClass("Reunited Fund")).toBe("other")
  })
})

describe("classifyPayorClass regression table against the pre-follow-up classifier", () => {
  it.each([
    ["UnitedHealthcare MedicareComplete", "medicare", "medicare"],
    ["BlueMedicare HMO", "medicare", "medicare"],
    ["MedicareBlue PPO", "medicare", "medicare"],
    ["AARP MedicareComplete", "medicare", "medicare"],
    ["MedicareAdvantage", "medicare", "medicare"],
    ["Medicare2", "medicare", "medicare"],
    ["MedicaidHMO", "medicaid", "medicaid"],
    ["BCBSTX", "commercial", "commercial"],
    ["BCBSIL", "commercial", "commercial"],
    ["UnitedHealthGroup", "commercial", "commercial"],
    ["UnitedHealthOne", "commercial", "commercial"],
    ["Cash Balance PPO", "commercial", "commercial"],
    ["Medicare Supplement PPO", "medicare", "medicare"],
    ["Medicare/Aetna PPO", "medicare", "medicare"],
    ["PPO - Medicare", "medicare", "medicare"],
    ["Medigap", "other", "other"],
    ["AARP Medigap PPO", "commercial", "commercial"],
    ["MA", "other", "other"],
    ["Community Plan", "other", "other"],
    ["Better Health", "other", "other"],
    ["BlueCross BlueShield", "other", "commercial"],
    ["Molina Marketplace", "other", "commercial"],
    ["CareSource Marketplace", "other", "commercial"],
    ["Ambetter Exchange", "other", "commercial"],
    ["UHCCP", "commercial", "medicaid"],
    ["UHC Community Plan", "commercial", "medicaid"],
    ["Molina MA", "other", "medicaid"],
    ["Humana MA", "commercial", "medicare"],
    ["Humana MA PPO", "commercial", "medicare"],
    ["MA - Humana", "commercial", "medicare"],
    ["Aetna MA", "commercial", "medicare"],
    ["MA PPO", "commercial", "medicare"],
    ["Kaiser Senior Advantage", "other", "medicare"],
  ] as const)("%s: was %s, now %s", (raw, _before, expected) => {
    expect(classifyPayorClass(raw)).toBe(expected)
  })
})

describe("MA as a Massachusetts suffix is not Medicare Advantage", () => {
  it.each([
    ["BCBS of MA", "commercial"],
    ["Blue Cross Blue Shield of MA", "commercial"],
    ["BCBS MA", "commercial"],
    ["Blue Cross MA", "commercial"],
    ["BCBS of MA HMO", "commercial"],
    ["BCBS MA PPO", "commercial"],
    ["BCBSMA", "commercial"],
    ["Anthem MA", "commercial"],
    ["Harvard Pilgrim MA", "commercial"],
    ["Tufts MA", "other"],
    ["Aetna of MA", "commercial"],
    ["PPO MA", "commercial"],
    ["HMO - MA", "commercial"],
    ["Humana MA", "medicare"],
    ["Aetna MA", "medicare"],
    ["UHC MA", "medicare"],
    ["UnitedHealthcare MA", "medicare"],
    ["Cigna MA", "medicare"],
    ["Wellcare MA", "medicare"],
    ["MA - Humana", "medicare"],
    ["Humana MA PPO", "medicare"],
    ["MA PPO", "medicare"],
    ["MA HMO", "medicare"],
    ["MAPD", "medicare"],
    ["Kaiser MA", "commercial"],
  ] as const)("%s → %s", (raw, expected) => {
    expect(classifyPayorClass(raw)).toBe(expected)
  })
})

