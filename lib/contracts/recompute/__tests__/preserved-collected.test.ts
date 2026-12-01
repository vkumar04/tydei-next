import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { periodKey, termPeriodKey } from "../preserved-collected"

const DIR = join(__dirname, "..")
const read = (f: string) => readFileSync(join(DIR, `${f}.ts`), "utf8")

const WRITERS: ReadonlyArray<readonly [string, number]> = [
  ["carve-out", 1],
  ["threshold", 1],
  ["po", 1],
  ["invoice", 1],
  ["volume-cpt-writer", 1],
  ["volume-cog-writer", 1],
  ["volume-po-writer", 1],
  ["accrual-engine", 1],
]

describe("every accrual writer loads the collected ledger and reconciles against it", () => {
  it.each(WRITERS)("%s loads it once per delete/insert pair (%i)", (name, n) => {
    const src = read(name as string)
    expect(
      (src.match(/loadPreservedCollectedPeriods\(/g) ?? []).length,
    ).toBe(n as number)
  })

  it.each(WRITERS)("%s reconciles its candidates against it (%i)", (name, n) => {
    const src = read(name as string)
    expect(
      (src.match(/reconcileWithCollected\(/g) ?? []).length,
    ).toBe(n as number)
  })

  it.each(WRITERS)("%s has as many reconciles as loads", (name) => {
    const src = read(name as string)
    const loads = (src.match(/loadPreservedCollectedPeriods\(/g) ?? []).length
    const reconciles = (src.match(/reconcileWithCollected\(/g) ?? []).length
    expect(reconciles).toBe(loads)
  })

  it("no writer hand-rolls its own preservation query", () => {
    for (const [name] of WRITERS) {
      const src = read(name as string)
      expect(src).not.toContain("preservedCollected.has(")
      expect(src).not.toContain("rateFromNote")
    }
    for (const [name] of WRITERS.filter(([n]) => n !== "accrual-engine")) {
      expect(read(name as string)).not.toMatch(/collectionDate:\s*\{\s*not:\s*null\s*\}/)
    }
  })

  it("every sub-writer wipes its own true-up rows with its term rows", () => {
    for (const [name] of WRITERS.filter(([n]) => n !== "accrual-engine")) {
      expect(read(name as string)).toContain("termAccrualWipe({")
    }
  })
})

describe("periodKey", () => {
  it("is date-only — payPeriod columns are @db.Date", () => {
    const a = periodKey(
      new Date("2025-01-01T00:00:00.000Z"),
      new Date("2025-12-31T23:59:59.999Z"),
    )
    const b = periodKey(new Date("2025-01-01"), new Date("2025-12-31"))
    expect(a).toBe(b)
    expect(a).toBe("2025-01-01|2025-12-31")
  })

  it("accepts strings and Dates interchangeably", () => {
    expect(periodKey("2024-06-01", "2025-05-31")).toBe(
      periodKey(new Date("2024-06-01"), new Date("2025-05-31")),
    )
  })

  it("distinguishes adjacent windows", () => {
    expect(periodKey("2024-01-01", "2024-12-31")).not.toBe(
      periodKey("2025-01-01", "2025-12-31"),
    )
  })
})

describe("termPeriodKey", () => {
  it("separates two terms on the same period", () => {
    expect(termPeriodKey("t-1", "2025-01-01", "2025-12-31")).not.toBe(
      termPeriodKey("t-2", "2025-01-01", "2025-12-31"),
    )
  })

  it("keys a missing term apart from every real term", () => {
    expect(termPeriodKey(null, "2025-01-01", "2025-12-31")).toBe("#2025-01-01|2025-12-31")
  })
})
