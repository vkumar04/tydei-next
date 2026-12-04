import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"

describe("contract report PDF prints no always-zero Volume column (x-report-dead-columns)", () => {
  it("the spend history table has Spend, Rebate Earned, Rebate Collected and Tier only", () => {
    const src = readFileSync(join(process.cwd(), "lib/pdf/contract-report.ts"), "utf8")
    expect(src).toContain(
      '[["Period", "Total Spend", "Rebate Earned", "Rebate Collected", "Tier"]]',
    )
    expect(src).not.toContain('"Volume"')
    expect(src).not.toContain("totalVolume")
  })
})
