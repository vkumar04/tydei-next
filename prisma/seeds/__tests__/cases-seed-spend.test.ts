import { describe, it, expect } from "vitest"
import { buildSeedCases, caseSupplySpend } from "../cases"
import type { Facilities } from "../health-systems"

const facilities = new Proxy(
  {},
  { get: (_target, key) => ({ id: `facility-${String(key)}` }) },
) as unknown as Facilities

describe("seeded case spend", () => {
  const cases = buildSeedCases(facilities)

  it("seeds every case's total spend as the sum of its supply lines", () => {
    expect(cases.length).toBeGreaterThan(0)
    for (const c of cases) {
      expect(c.supplies.length).toBeGreaterThan(0)
      expect(c.totalSpend).toBeCloseTo(caseSupplySpend(c.supplies), 2)
    }
  })

  it("gives CS-2025-004 a header spend equal to its three supply rows", () => {
    const c = cases.find((x) => x.caseNumber === "CS-2025-004")
    expect(c?.totalSpend).toBe(1865)
  })

  it("varies the spend of the generated variants", () => {
    const variants = cases.filter((x) => x.caseNumber.startsWith("CS-2025-004-V"))
    expect(variants).toHaveLength(7)
    expect(new Set(variants.map((v) => v.totalSpend)).size).toBeGreaterThan(1)
  })
})
