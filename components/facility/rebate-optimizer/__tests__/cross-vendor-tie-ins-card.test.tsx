import { describe, it, expect, vi } from "vitest"
import { renderToStaticMarkup } from "react-dom/server"
import type { CrossVendorTieInRow } from "@/lib/actions/analytics/cross-vendor-tie-in"

const rows: CrossVendorTieInRow[] = [
  {
    id: "tie-1",
    name: "Ortho bundle",
    status: "active",
    effectiveDate: "2026-01-01T00:00:00.000Z",
    expirationDate: "2026-12-31T00:00:00.000Z",
    facilityBonusRate: 1,
    facilityBonusRequirement: "all_compliant",
    result: {
      allCompliant: false,
      vendorRebateTotal: 0,
      facilityBonus: 0,
      totalRebate: 0,
    } as CrossVendorTieInRow["result"],
    members: [
      {
        vendorId: "v-1",
        vendorName: "With Contract",
        minimumSpend: 1_000,
        rebateContribution: 2,
        currentSpend: 500,
        compliant: false,
        metPct: 50,
        countsAllPurchases: false,
      },
      {
        vendorId: "v-2",
        vendorName: "Without Contract",
        minimumSpend: 1_000,
        rebateContribution: 2,
        currentSpend: 800,
        compliant: false,
        metPct: 80,
        countsAllPurchases: true,
      },
    ],
  },
]

vi.mock("@tanstack/react-query", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-query")>()),
  useQuery: () => ({ data: rows, isLoading: false }),
}))

import { CrossVendorTieInsCard } from "@/components/facility/rebate-optimizer/cross-vendor-tie-ins-card"

const NOTE = "No contract: all purchases at your facility count"

describe("CrossVendorTieInsCard", () => {
  it("notes only the vendor whose purchases all count and never heads every figure as matched", () => {
    const html = renderToStaticMarkup(<CrossVendorTieInsCard facilityId="fac-1" />)
    expect(html).not.toContain("Matched spend")
    expect(html).toContain("contract unless noted")
    expect(html.split(NOTE)).toHaveLength(2)
    expect(html.indexOf(NOTE)).toBeGreaterThan(html.indexOf("Without Contract"))
  })
})
