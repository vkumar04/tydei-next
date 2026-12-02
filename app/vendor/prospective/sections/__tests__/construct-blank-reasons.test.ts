import { describe, expect, it } from "vitest"

type Construct = {
  benchmarkId: string | null
  floor: string
  current: string
  annualVolume: string
}

function blankReasons(
  constructs: Construct[],
  priceLoadedCount: number,
  usageLoadedCount: number,
): string[] {
  const fromBenchmark = constructs.filter((c) => c.benchmarkId)
  if (fromBenchmark.length === 0) return []
  const reasons: string[] = []
  if (fromBenchmark.some((c) => !c.floor)) {
    reasons.push(
      "Floor needs a Min / Hard Floor or 25th-percentile column, which your benchmark file does not have",
    )
  }
  if (fromBenchmark.some((c) => !c.current)) {
    reasons.push(
      priceLoadedCount > 0
        ? "Current needs a Current price column on the benchmark file, or a price-file row matching the item number — these products have neither"
        : "Current needs a Current price column on the benchmark file, or a price file (none loaded)",
    )
  }
  if (fromBenchmark.some((c) => !c.annualVolume)) {
    reasons.push(
      usageLoadedCount > 0
        ? "Volume needs an Annual units column on the benchmark file, or a usage-file row matching the item number — these products have neither"
        : "Volume needs an Annual units column on the benchmark file, or a usage file (none loaded)",
    )
  }
  return reasons
}

const BLANK_ROW: Construct = {
  benchmarkId: "b-cemented-knee",
  floor: "",
  current: "",
  annualVolume: "",
}

describe("why a benchmark construct's cells are blank", () => {
  it("names all three causes when neither the benchmark file nor the side files carry them", () => {
    const r = blankReasons([BLANK_ROW], 0, 0)
    expect(r).toHaveLength(3)
    expect(r[0]).toMatch(/Min \/ Hard Floor or 25th-percentile/)
    expect(r[1]).toMatch(/price file \(none loaded\)/)
    expect(r[2]).toMatch(/usage file \(none loaded\)/)
  })

  it("names the benchmark file's own column as a source, not just the side file", () => {
    const r = blankReasons([BLANK_ROW], 0, 0)
    expect(r[1]).toMatch(/Current price column on the benchmark file/)
    expect(r[2]).toMatch(/Annual units column on the benchmark file/)
  })

  it("distinguishes 'file not loaded' from 'loaded but did not match'", () => {
    const r = blankReasons([BLANK_ROW], 12, 12)
    expect(r[1]).toMatch(/did not match|have neither/)
    expect(r[2]).toMatch(/did not match|have neither/)
    expect(r.join(" ")).not.toMatch(/none loaded/)
  })

  it("says nothing when the benchmark file carried the columns", () => {
    const seededFromBenchmark: Construct = {
      benchmarkId: "b-full",
      floor: "2850",
      current: "3800",
      annualVolume: "240",
    }
    expect(blankReasons([seededFromBenchmark], 0, 0)).toEqual([])
  })

  it("ignores hand-added custom rows — blanks there are the user's own", () => {
    const custom: Construct = {
      benchmarkId: null,
      floor: "",
      current: "",
      annualVolume: "",
    }
    expect(blankReasons([custom], 0, 0)).toEqual([])
  })

  it("reports a cause when ANY benchmark row is missing it, not only all", () => {
    const full: Construct = {
      benchmarkId: "b-full",
      floor: "2800",
      current: "3200",
      annualVolume: "300",
    }
    const r = blankReasons([full, BLANK_ROW], 1, 1)
    expect(r).toHaveLength(3)
  })
})
