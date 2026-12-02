import { describe, expect, it } from "vitest"
import {
  seedConstructFromBenchmark,
  type ConstructSeedBenchmark,
} from "../construct-seed"

const EMPTY: ConstructSeedBenchmark = {
  currentPrice: 0,
  annualUnits: 0,
  minPrice: 0,
  percentile25: 0,
  percentile50: 0,
  nationalAvgPrice: 0,
}

const bench = (over: Partial<ConstructSeedBenchmark>): ConstructSeedBenchmark => ({
  ...EMPTY,
  ...over,
})

const CEMENTED_KNEE = bench({
  currentPrice: 3800,
  annualUnits: 0,
  minPrice: 2850,
  nationalAvgPrice: 3300,
})

describe("seedConstructFromBenchmark — the real workbook", () => {
  it("fills Current, Floor and Target from the benchmark row alone", () => {
    expect(seedConstructFromBenchmark(CEMENTED_KNEE)).toEqual({
      current: "3800",
      floor: "2850",
      target: "3300",
      annualVolume: "",
    })
  })

  it("never emits an Ask — it is typed by hand", () => {
    const seeded = seedConstructFromBenchmark(
      bench({ currentPrice: 3800, nationalAvgPrice: 3300, minPrice: 2850 }),
      { price: 4000, volume: 100 },
    )
    expect(seeded).not.toHaveProperty("ask")
  })

  it("fills Volume too once the units column carries numbers", () => {
    const seeded = seedConstructFromBenchmark(
      bench({ ...CEMENTED_KNEE, annualUnits: 240 }),
    )
    expect(seeded.annualVolume).toBe("240")
  })
})

describe("seedConstructFromBenchmark — precedence", () => {
  it("prefers the benchmark row over the price and usage files", () => {
    const seeded = seedConstructFromBenchmark(
      bench({ currentPrice: 3800, annualUnits: 240, nationalAvgPrice: 3300 }),
      { price: 9999, volume: 8888 },
    )
    expect(seeded.current).toBe("3800")
    expect(seeded.annualVolume).toBe("240")
  })

  it("falls back to the price and usage files when the row has neither", () => {
    const seeded = seedConstructFromBenchmark(
      bench({ nationalAvgPrice: 3300, minPrice: 2850 }),
      { price: 4000, volume: 120 },
    )
    expect(seeded.current).toBe("4000")
    expect(seeded.annualVolume).toBe("120")
    expect(seeded.target).toBe("3300")
    expect(seeded.floor).toBe("2850")
  })

  it("treats an absent column (0) as absent, not as a real zero", () => {
    const seeded = seedConstructFromBenchmark(bench({ nationalAvgPrice: 3300 }))
    expect(seeded.current).toBe("")
    expect(seeded.annualVolume).toBe("")
    expect(seeded.floor).toBe("")
  })

  it("leaves a cell blank when neither source has it", () => {
    expect(seedConstructFromBenchmark(EMPTY)).toEqual({
      current: "",
      floor: "",
      target: "",
      annualVolume: "",
    })
  })
})

describe("seedConstructFromBenchmark — market-column fallbacks", () => {
  it("Floor prefers Min / Hard Floor, then P25", () => {
    expect(
      seedConstructFromBenchmark(bench({ minPrice: 2800, percentile25: 3100 }))
        .floor,
    ).toBe("2800")
    expect(
      seedConstructFromBenchmark(bench({ percentile25: 3100 })).floor,
    ).toBe("3100")
  })

  it("Target prefers the median, then the national average", () => {
    expect(
      seedConstructFromBenchmark(
        bench({ percentile50: 3250, nationalAvgPrice: 3300 }),
      ).target,
    ).toBe("3250")
    expect(
      seedConstructFromBenchmark(bench({ nationalAvgPrice: 3300 })).target,
    ).toBe("3300")
  })

  it("keeps Target on a market number even when the row has a Current price", () => {
    expect(
      seedConstructFromBenchmark(
        bench({ currentPrice: 3800, nationalAvgPrice: 3300 }),
      ).target,
    ).toBe("3300")
  })

  it("emits plain numeric strings the number inputs accept", () => {
    const seeded = seedConstructFromBenchmark(
      bench({ currentPrice: 3800.5, minPrice: 2850, annualUnits: 240 }),
    )
    for (const v of [seeded.current, seeded.floor, seeded.annualVolume]) {
      expect(v).toMatch(/^\d+(\.\d+)?$/)
      expect(Number(v)).not.toBeNaN()
    }
    expect(seeded.current).toBe("3800.5")
  })
})
