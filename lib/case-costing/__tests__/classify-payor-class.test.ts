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
