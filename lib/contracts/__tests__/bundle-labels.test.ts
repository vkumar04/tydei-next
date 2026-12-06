import { describe, expect, it } from "vitest"
import {
  bundleMinimumMetPctLabel,
  bundleModeLabel,
  showNoBundlesEmptyState,
} from "@/lib/contracts/bundle-labels"

describe("bundle labels", () => {
  it("never prints a raw compliance-mode enum", () => {
    expect(bundleModeLabel("all_or_nothing")).toBe("All-or-nothing")
    expect(bundleModeLabel("proportional")).toBe("Proportional")
    expect(bundleModeLabel("cross_vendor")).toBe("Cross-vendor")
    expect(bundleModeLabel("some_new_mode")).toBe("Some new mode")
    expect(bundleModeLabel(null)).toBe("—")
  })

  it("does not round a missed minimum up to 100%", () => {
    expect(bundleMinimumMetPctLabel((1_496_368 / 1_500_000) * 100, false)).toBe("99.7%")
    expect(bundleMinimumMetPctLabel(99.999, false)).toBe("99.9%")
    expect(bundleMinimumMetPctLabel(100, true)).toBe("100%")
    expect(bundleMinimumMetPctLabel(45.4, false)).toBe("45%")
    expect(bundleMinimumMetPctLabel(120.2, true)).toBe("120%")
  })
})

describe("showNoBundlesEmptyState", () => {
  it("shows the empty state only when there are no bundles and no cross-vendor tie-ins", () => {
    expect(showNoBundlesEmptyState(0, 0)).toBe(true)
    expect(showNoBundlesEmptyState(0, 1)).toBe(false)
    expect(showNoBundlesEmptyState(2, 0)).toBe(false)
    expect(showNoBundlesEmptyState(3, 1)).toBe(false)
  })
})
