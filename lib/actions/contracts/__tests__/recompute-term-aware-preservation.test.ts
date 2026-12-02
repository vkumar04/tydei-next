import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import {
  collectedLedgerFromRows,
  reconcileWithCollected,
  type AccrualCandidate,
} from "@/lib/contracts/recompute/preserved-collected"

const SRC = readFileSync(
  join(__dirname, "..", "..", "..", "contracts", "recompute", "accrual-engine.ts"),
  "utf8",
)

const ARTHREX_DISTAL = "term-distal-2pct"
const ARTHREX_LADDER = "term-ladder-3-5-6"
const Y2025 = { start: new Date("2025-01-01T00:00:00.000Z"), end: new Date("2025-12-31T23:59:59.999Z") }

function candidate(termId: string, earned: number): AccrualCandidate {
  return {
    termId,
    periodStart: Y2025.start,
    periodEnd: Y2025.end,
    rebateEarned: earned,
    emit: earned > 0,
    row: {
      contractId: "c-arthrex",
      facilityId: "f-1",
      rebateEarned: earned,
      payPeriodStart: Y2025.start,
      payPeriodEnd: Y2025.end,
      notes: `[auto-accrual] 2025 · ${termId}`,
    },
  }
}

describe("recompute preserves collected rows per TERM via Rebate.termId", () => {
  it("loads the collected ledger keyed by the spend terms' ids", () => {
    expect(SRC).toContain("loadPreservedCollectedPeriods({")
    expect(SRC).toMatch(/termIds:\s*spendTermIds/)
    expect(SRC).toContain("reconcileWithCollected(spendCandidates, preservedCollected, now)")
  })

  it("no longer parses the applied rate out of the note", () => {
    expect(SRC).not.toContain("rateFromNote")
    expect(SRC).not.toContain("preservedTermKeys")
    expect(SRC).not.toContain("RATE_IN_NOTE")
  })

  it("stamps the owning term on period-eval rows", () => {
    const periodEval = SRC.slice(SRC.indexOf("for (const b of periodBuckets)"))
    expect(periodEval).toMatch(/spendRow\(term\.id,/)
  })

  it("a collected row on one term never suppresses the other term's row for the same period", () => {
    const ledger = collectedLedgerFromRows([
      {
        termId: ARTHREX_LADDER,
        payPeriodStart: "2025-01-01",
        payPeriodEnd: "2025-12-31",
        rebateEarned: "287408.09",
      },
    ])
    const out = reconcileWithCollected(
      [candidate(ARTHREX_LADDER, 287_408.09), candidate(ARTHREX_DISTAL, 114_963.24)],
      ledger,
    )
    expect(out.rows).toHaveLength(1)
    expect(out.rows[0].termId).toBe(ARTHREX_DISTAL)
    expect(Number(out.rows[0].rebateEarned)).toBeCloseTo(114_963.24, 2)
    expect(out.trueUps).toBe(0)
  })

  it("a legacy collected row with no termId is netted once against every term's recompute for the period", () => {
    const ledger = collectedLedgerFromRows([
      {
        termId: null,
        payPeriodStart: "2025-01-01",
        payPeriodEnd: "2025-12-31",
        rebateEarned: "500.00",
      },
    ])
    const out = reconcileWithCollected(
      [candidate(ARTHREX_LADDER, 287_408.09), candidate(ARTHREX_DISTAL, 114_963.24)],
      ledger,
    )
    expect(out.rows).toHaveLength(1)
    expect(out.rows[0].termId).toBeNull()
    expect(String(out.rows[0].notes)).toMatch(/^\[auto-true-up\] · recomputed \$402371\.33 vs collected \$500\.00/)
    expect(Number(out.rows[0].rebateEarned)).toBeCloseTo(401_871.33, 2)
    expect(out.trueUps).toBe(1)
    expect(out.sumEarned + 500).toBeCloseTo(287_408.09 + 114_963.24, 2)
  })
})
