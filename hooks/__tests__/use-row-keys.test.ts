import { describe, expect, it } from "vitest"
import { alignRowKeys } from "../use-row-keys"

describe("alignRowKeys", () => {
  it("leaves keys alone when the row count matches", () => {
    expect(alignRowKeys(["a", "b"], 2, 0)).toEqual({ aligned: ["a", "b"], extended: false, nextSeq: 0 })
  })

  it("truncates when rows were removed outside the hook", () => {
    expect(alignRowKeys(["a", "b", "c"], 1, 4)).toEqual({ aligned: ["a"], extended: false, nextSeq: 4 })
  })

  it("mints never-repeating keys across repeated external growth and removal", () => {
    const first = alignRowKeys([], 3, 0)
    const afterRemove = first.aligned.filter((_, i) => i !== 0)
    const second = alignRowKeys(afterRemove, 4, first.nextSeq)
    expect(new Set(second.aligned).size).toBe(second.aligned.length)
    expect(second.aligned).toEqual(["row-ext-1", "row-ext-2", "row-ext-3", "row-ext-4"])
    expect(second.nextSeq).toBe(5)
  })
})
