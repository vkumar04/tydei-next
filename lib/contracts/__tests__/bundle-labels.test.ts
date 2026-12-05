import { describe, expect, it } from "vitest"
import {
  bundleMinimumMetPctLabel,
  bundleModeLabel,
  crossVendorTieInsElsewhereNote,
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

describe("crossVendorTieInsElsewhereNote", () => {
  it("tells the bundles page where cross-vendor tie-ins live", () => {
    expect(crossVendorTieInsElsewhereNote(0)).toBeNull()
    expect(crossVendorTieInsElsewhereNote(1)).toBe(
      "1 active cross-vendor tie-in is set up separately and not listed here. See them on the Rebate Optimizer.",
    )
    expect(crossVendorTieInsElsewhereNote(2)).toContain("2 active cross-vendor tie-ins are")
  })
})
