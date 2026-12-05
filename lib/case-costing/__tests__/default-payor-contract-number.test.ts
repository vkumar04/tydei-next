import { describe, it, expect, vi } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"

vi.mock("@/lib/db", () => ({ prisma: {} }))

import { defaultPayorContractNumber } from "@/lib/case-costing/payor-contract-writes"

describe("defaultPayorContractNumber", () => {
  it("does not repeat the payor name shown beside it", () => {
    expect(defaultPayorContractNumber("2026-01-01")).toBe("Effective 2026-01-01")
  })

  it("is what both create actions fall back to", () => {
    for (const file of ["lib/actions/facility-payor-contracts.ts", "lib/actions/admin/payor-contracts.ts"]) {
      const src = readFileSync(join(process.cwd(), file), "utf8")
      expect(src).toContain("defaultPayorContractNumber(parsed.effectiveDate)")
      expect(src).not.toContain("`${parsed.payorName} (${parsed.effectiveDate})`")
    }
  })
})
