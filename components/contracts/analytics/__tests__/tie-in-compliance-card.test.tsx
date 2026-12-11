import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it, vi } from "vitest"

vi.mock("@/lib/actions/analytics/tie-in-compliance", () => ({ getTieInCompliance: vi.fn() }))

import {
  TIE_IN_NO_TERMS_NOTE,
  TIE_IN_TERM_COMMITMENTS_TITLE,
  TieInComplianceCard,
} from "@/components/contracts/analytics/tie-in-compliance-card"

type CardData = NonNullable<React.ComponentProps<typeof TieInComplianceCard>["initialData"]>

const base: CardData = {
  mode: "all_or_nothing",
  members: [],
  membersMet: 0,
  compliant: false,
  overallCompliance: 0,
  projectedRebate: 0,
}

function html(data: CardData, portal: "facility" | "vendor") {
  return renderToStaticMarkup(
    <QueryClientProvider client={new QueryClient()}>
      <TieInComplianceCard contractId="c-1" portal={portal} initialData={data} />
    </QueryClientProvider>,
  )
}

describe("TieInComplianceCard", () => {
  it.each(["facility", "vendor"] as const)(
    "does not report bundle membership for a contract with no terms (%s)",
    (portal) => {
      const out = html(base, portal)
      expect(out).toContain(TIE_IN_TERM_COMMITMENTS_TITLE)
      expect(out).toContain(TIE_IN_NO_TERMS_NOTE[portal])
      expect(out).not.toMatch(/No members|Bundle Compliance|0 of 0|combobox/)
    },
  )

  it("labels its rows as the contract's terms", () => {
    const out = html(
      {
        ...base,
        compliant: true,
        membersMet: 1,
        members: [
          {
            name: "Semi-annual schedule",
            minimumSpend: 100,
            proratedMinimum: 50,
            currentSpend: 60,
            metPct: 100,
            met: true,
            periodStart: "2026-07-01",
            periodEnd: "2026-12-31",
          },
        ],
      } as CardData,
      "facility",
    )
    expect(out).toContain("Terms at commitment")
    expect(out).toContain("1 of 1")
    expect(out).toContain("Compliant")
    expect(out).not.toMatch(/bundle/i)
  })
})
