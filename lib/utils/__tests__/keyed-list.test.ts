import { describe, expect, it } from "vitest"
import { keyedBy, keyedStrings, placeholderKeys } from "../keyed-list"

describe("keyedBy", () => {
  it("derives keys from content and disambiguates duplicates", () => {
    const rows = [{ sku: "A" }, { sku: "B" }, { sku: "A" }, { sku: "A" }]
    expect(keyedBy(rows, (r) => r.sku).map((k) => k.key)).toEqual(["A", "B", "A#1", "A#2"])
  })

  it("keeps a row's key when an unrelated row is removed", () => {
    const before = keyedStrings(["x", "y", "z"])
    const after = keyedStrings(["x", "z"])
    expect(after.find((k) => k.item === "z")?.key).toBe(before.find((k) => k.item === "z")?.key)
  })
})

describe("placeholderKeys", () => {
  it("returns unique deterministic keys", () => {
    expect(placeholderKeys(3, "s")).toEqual(["s-1", "s-2", "s-3"])
  })
})
