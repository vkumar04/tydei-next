import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { payorClassDisplayLabel } from "@/lib/case-costing/case-costing-labels"

describe("payorClassDisplayLabel", () => {
  it("turns stored slugs into readable names", () => {
    expect(payorClassDisplayLabel("blue_cross")).toBe("Blue Cross")
    expect(payorClassDisplayLabel("medicare")).toBe("Medicare")
    expect(payorClassDisplayLabel("self_pay")).toBe("Self-pay")
    expect(payorClassDisplayLabel("workers_comp")).toBe("Workers' comp")
    expect(payorClassDisplayLabel("united")).toBe("United")
  })

  it("keeps an imported payor name as written", () => {
    expect(payorClassDisplayLabel("BCBS of MA HMO")).toBe("BCBS of MA HMO")
    expect(payorClassDisplayLabel("Humana MA")).toBe("Humana MA")
  })

  it("returns null for a blank class", () => {
    expect(payorClassDisplayLabel(null)).toBeNull()
    expect(payorClassDisplayLabel("  ")).toBeNull()
  })

  it("is what the case detail header prints", () => {
    const src = readFileSync(
      join(process.cwd(), "components/facility/case-costing/case-detail-client.tsx"),
      "utf8",
    )
    expect(src).toContain("payorClassDisplayLabel(detail.payorClass)")
    expect(src).not.toContain("${detail.payorClass}")
  })
})
