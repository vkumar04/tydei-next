import { describe, expect, it } from "vitest"
import { mapInBatchesSettled } from "@/lib/utils/map-in-batches"

describe("mapInBatchesSettled", () => {
  it("keeps every item's result in order when one item rejects", async () => {
    const items = ["a", "b", "c", "d", "e"]
    const results = await mapInBatchesSettled(items, 2, async (item, index) => {
      if (item === "c") throw new Error("boom")
      return `${item}${index}`
    })
    expect(results.map((r) => r.item)).toEqual(items)
    expect(results.map((r) => (r.ok ? r.value : null))).toEqual(["a0", "b1", null, "d3", "e4"])
    const failed = results.find((r) => !r.ok)
    expect(failed && !failed.ok ? (failed.error as Error).message : null).toBe("boom")
  })

  it("never runs more than the batch size at once", async () => {
    let running = 0
    let peak = 0
    await mapInBatchesSettled([1, 2, 3, 4, 5, 6, 7], 3, async () => {
      running++
      peak = Math.max(peak, running)
      await new Promise((r) => setTimeout(r, 1))
      running--
    })
    expect(peak).toBe(3)
  })
})
