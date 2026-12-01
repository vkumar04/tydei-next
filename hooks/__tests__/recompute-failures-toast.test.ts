import { describe, it, expect, vi, beforeEach } from "vitest"

const warning = vi.hoisted(() => vi.fn())
vi.mock("sonner", () => ({ toast: { warning } }))

import {
  recomputeFailuresMessage,
  warnRecomputeFailures,
} from "@/hooks/recompute-failures-toast"

beforeEach(() => warning.mockClear())

describe("warnRecomputeFailures", () => {
  it("shows one non-blocking warning naming the action and the failed steps", () => {
    warnRecomputeFailures("COG match", {
      recomputeFailures: [
        { step: "accrual-recompute (c-1)", reason: "lock timeout" },
        { step: "refresh-metrics (vendor v-1) (c-2)", reason: "deadlock" },
      ],
    })
    expect(warning).toHaveBeenCalledTimes(1)
    const [message, options] = warning.mock.calls[0]
    expect(message).toContain("COG match succeeded, but rebates may be stale")
    expect(message).toContain("2 recompute steps failed")
    expect(message).toContain("accrual-recompute (c-1); refresh-metrics (vendor v-1) (c-2)")
    expect(options).toEqual({ duration: 12_000 })
  })

  it("stays silent when nothing failed or the result carries no failures", () => {
    warnRecomputeFailures("Contract update", { recomputeFailures: [] })
    warnRecomputeFailures("Contract update", {})
    warnRecomputeFailures("Contract update", null)
    expect(warning).not.toHaveBeenCalled()
  })

  it("truncates long failure lists", () => {
    const failures = Array.from({ length: 5 }, (_, i) => ({ step: `s${i}`, reason: "x" }))
    expect(recomputeFailuresMessage("Pricing import", failures)).toContain("s0; s1; s2; …+2 more")
  })
})
