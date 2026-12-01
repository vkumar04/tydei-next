import { describe, expect, it } from "vitest"
import {
  AUTO_ACCRUAL_PREFIXES,
  MANUAL_ADJUSTMENT_PREFIX,
  engineAccrualPrefixOf,
  isEngineAccrualNotes,
  preserveEngineAccrualPrefix,
} from "../auto-accrual-prefixes"

describe("engine accrual notes helpers", () => {
  it("recognizes every writer's prefix", () => {
    for (const p of AUTO_ACCRUAL_PREFIXES) expect(isEngineAccrualNotes(`${p} x`)).toBe(true)
  })

  it("treats manual, adjustment and empty notes as not engine-owned", () => {
    expect(isEngineAccrualNotes("manual")).toBe(false)
    expect(isEngineAccrualNotes(`${MANUAL_ADJUSTMENT_PREFIX} added`)).toBe(false)
    expect(isEngineAccrualNotes(null)).toBe(false)
    expect(isEngineAccrualNotes("note mentioning [auto-accrual] later")).toBe(false)
  })

  it("re-prepends a stripped prefix and leaves an intact one alone", () => {
    expect(preserveEngineAccrualPrefix("[auto-volume-accrual] old", "new")).toBe("[auto-volume-accrual] new")
    expect(preserveEngineAccrualPrefix("[auto-volume-accrual] old", "[auto-volume-accrual] new")).toBe("[auto-volume-accrual] new")
    expect(preserveEngineAccrualPrefix("manual", "new")).toBe("new")
    expect(engineAccrualPrefixOf("[auto-po-accrual] y")).toBe("[auto-po-accrual]")
  })
})
