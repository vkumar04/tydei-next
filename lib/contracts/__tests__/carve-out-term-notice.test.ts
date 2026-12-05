import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import {
  carveOutTermNotRecreatedNotice,
  formatCarveOutDeletedDate,
} from "@/lib/contracts/carve-out-term-notice"

describe("carve-out term not recreated notice", () => {
  it("names the deletion date in UTC and points at Terms", () => {
    const msg = carveOutTermNotRecreatedNotice("2026-12-03T23:59:00.000Z")
    expect(msg).toContain("was not recreated because it was deleted on Dec 3, 2026")
    expect(msg).toMatch(/add one under Terms/)
  })

  it("accepts a Date and never prints Invalid Date", () => {
    expect(formatCarveOutDeletedDate(new Date(Date.UTC(2026, 0, 5)))).toBe("Jan 5, 2026")
    expect(formatCarveOutDeletedDate("not a date")).toBe("an earlier date")
  })

  it("the Pricing tab shows the notice from the import result", () => {
    const tab = readFileSync(
      join(process.cwd(), "components/contracts/contract-pricing-tab.tsx"),
      "utf8",
    )
    expect(tab).toContain("carveOutTermNotRecreatedNotice(result.data.carveOutTermDeletedAt)")
    expect(tab).toContain('data-testid="pricing-carve-out-notice"')
  })
})
