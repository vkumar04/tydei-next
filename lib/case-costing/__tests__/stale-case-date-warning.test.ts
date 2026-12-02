import { describe, expect, it } from "vitest"
import { staleCaseDateWarning } from "@/lib/case-costing/stale-case-date-warning"

const NOW = new Date("2026-12-02T15:00:00Z")

describe("staleCaseDateWarning", () => {
  it("returns null when every case is inside the trailing 12 months", () => {
    expect(
      staleCaseDateWarning(
        [new Date("2026-11-01T00:00:00Z"), new Date("2025-12-03T00:00:00Z")],
        NOW,
      ),
    ).toBeNull()
  })

  it("returns null for an empty upload", () => {
    expect(staleCaseDateWarning([], NOW)).toBeNull()
  })

  it("counts the stale cases and names the oldest date", () => {
    expect(
      staleCaseDateWarning(
        [
          new Date("2026-11-01T00:00:00Z"),
          new Date("2023-04-15T00:00:00Z"),
          new Date("2024-06-30T00:00:00Z"),
        ],
        NOW,
      ),
    ).toBe(
      "2 of 3 cases are dated more than 12 months ago (oldest 2023-04-15). Their dates were kept; contract-term pricing and trailing-12-month views use the real dates.",
    )
  })

  it("ignores invalid dates when finding stale cases", () => {
    expect(staleCaseDateWarning([new Date("nope")], NOW)).toBeNull()
  })
})
