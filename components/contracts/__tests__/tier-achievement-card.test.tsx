import { describe, expect, it } from "vitest"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { renderToStaticMarkup } from "react-dom/server"
import { vi } from "vitest"

vi.mock("@/lib/actions/contracts/accrual", () => ({ getAccrualTimeline: vi.fn() }))

import {
  TierAchievementCard,
  tierPeriodLabel,
} from "@/components/contracts/tabs/tier-achievement-card"
import { queryKeys } from "@/lib/query-keys"

const period = (over: Record<string, unknown>) => ({
  termId: "t1",
  periodStart: "2024-06-01T00:00:00.000Z",
  periodEnd: "2025-05-31T23:59:59.999Z",
  tierSpend: 2_101_116.76,
  tierAchieved: 3,
  open: false,
  ...over,
})

function render(termId: string | null, carveOutNotice = false) {
  const client = new QueryClient()
  client.setQueryData(queryKeys.contracts.accrualTimeline("c1"), {
    tierPeriods: [
      period({}),
      period({
        periodStart: "2026-06-01T00:00:00.000Z",
        periodEnd: "2027-05-31T23:59:59.999Z",
        tierSpend: 510_691.16,
        tierAchieved: 0,
        open: true,
      }),
      period({ termId: "other", tierAchieved: 9 }),
    ],
  })
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <TierAchievementCard
        contractId="c1"
        termId={termId}
        evaluationPeriod="annual"
        carveOutNotice={carveOutNotice}
      />
    </QueryClientProvider>,
  )
}

describe("TierAchievementCard", () => {
  it("shows the term's own periods and tiers, and marks the open one", () => {
    const html = render("t1")
    expect(html).toContain("Tier 3")
    expect(html).toContain("Below first tier so far")
    expect(html).toContain("$2,101,117")
    expect(html).not.toContain("Tier 9")
  })

  it("keeps the carve-out notice and the empty state", () => {
    expect(render(null, true)).toContain("carve-out contract")
    expect(render(null)).toContain("No tier periods yet.")
  })

  it("labels closed and open periods", () => {
    expect(tierPeriodLabel({ tierAchieved: 2, open: false })).toBe("Tier 2")
    expect(tierPeriodLabel({ tierAchieved: 1, open: true })).toBe("Tier 1 so far")
    expect(tierPeriodLabel({ tierAchieved: 0, open: false })).toBe("Below first tier")
  })
})
