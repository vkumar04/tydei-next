import { describe, expect, it, vi } from "vitest"

vi.mock("@/lib/actions/analytics/tie-in-compliance", () => ({ getTieInCompliance: vi.fn() }))

import { TIE_IN_COMPLIANCE_BASIS_NOTE } from "@/components/contracts/analytics/tie-in-compliance-card"

describe("tie-in compliance basis note", () => {
  it("tells a vendor the projection is on contract-tagged purchases and never mentions the optimizer", () => {
    expect(TIE_IN_COMPLIANCE_BASIS_NOTE.vendor).toMatch(/contract-tagged purchases/)
    expect(TIE_IN_COMPLIANCE_BASIS_NOTE.vendor).not.toMatch(/optimizer/i)
    expect(TIE_IN_COMPLIANCE_BASIS_NOTE.vendor).not.toMatch(/all spend in the terms/)
  })

  it("tells the facility the projection is the optimizer's figure on all spend in scope", () => {
    expect(TIE_IN_COMPLIANCE_BASIS_NOTE.facility).toMatch(/rebate optimizer/)
    expect(TIE_IN_COMPLIANCE_BASIS_NOTE.facility).toMatch(/all spend in the terms' scope/)
  })
})
