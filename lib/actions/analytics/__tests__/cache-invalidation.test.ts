import { describe, expect, it, vi, beforeEach } from "vitest"

vi.mock("next/cache", () => import("@/tests/setup/next-cache-mock"))

describe("analytics cache wiring (Cache Components rollout)", () => {
  beforeEach(() => {
    vi.resetModules()
  })

  it("invalidateContractAnalytics calls updateTag with analytics:contract:<id>", async () => {
    const cacheModule = await import("next/cache")
    const updateTagSpy = vi.mocked(cacheModule.updateTag)
    updateTagSpy.mockClear()

    const { invalidateContractAnalytics } = await import("../_cache")
    await invalidateContractAnalytics("contract-1")

    expect(updateTagSpy).toHaveBeenCalledWith("analytics:contract:contract-1")
  })

  it("invalidateFacilityAnalytics tags with analytics:facility:<id>", async () => {
    const cacheModule = await import("next/cache")
    const updateTagSpy = vi.mocked(cacheModule.updateTag)
    updateTagSpy.mockClear()

    const { invalidateFacilityAnalytics } = await import("../_cache")
    await invalidateFacilityAnalytics("fac-1")

    expect(updateTagSpy).toHaveBeenCalledWith("analytics:facility:fac-1")
  })

  it("invalidateVendorAnalytics tags with analytics:vendor:<id>", async () => {
    const cacheModule = await import("next/cache")
    const updateTagSpy = vi.mocked(cacheModule.updateTag)
    updateTagSpy.mockClear()

    const { invalidateVendorAnalytics } = await import("../_cache")
    await invalidateVendorAnalytics("vendor-1")

    expect(updateTagSpy).toHaveBeenCalledWith("analytics:vendor:vendor-1")
  })

  it("read and write sides use the SAME tag-builder module — no drift", async () => {
    const cached = await import("../_cached")
    const writeSide = await import("../_cache")
    expect(cached.contractAnalyticsTag("X")).toBe("analytics:contract:X")
    const cacheModule = await import("next/cache")
    const updateTagSpy = vi.mocked(cacheModule.updateTag)
    updateTagSpy.mockClear()
    await writeSide.invalidateContractAnalytics("X")
    expect(updateTagSpy).toHaveBeenCalledWith(cached.contractAnalyticsTag("X"))
  })
})
