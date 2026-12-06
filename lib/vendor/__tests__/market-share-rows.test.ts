import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { marketShareDeltaPp } from "@/lib/vendor/market-share-rows"

describe("marketShareDeltaPp", () => {
  it("rounds the raw difference once", () => {
    expect(marketShareDeltaPp(66.741, 62.457)).toBe(4.3)
    expect(marketShareDeltaPp(67.534, 62.457)).toBe(5.1)
  })

  it("is null with no prior period", () => {
    expect(marketShareDeltaPp(66.741, null)).toBeNull()
  })

  it("hero and Overview card read the same delta", () => {
    const read = (f: string) =>
      readFileSync(join(process.cwd(), "components/vendor/market-share", f), "utf8")
    expect(read("market-share-client.tsx")).toContain("marketShareDeltaPp(")
    expect(read("market-share-charts.tsx")).toContain("marketShareDeltaPp(")
    expect(read("market-share-hero.tsx")).toContain("stats.sharePctDeltaPp")
    expect(read("market-share-hero.tsx")).not.toMatch(/overallSharePct - stats\.priorSharePct/)
  })
})
