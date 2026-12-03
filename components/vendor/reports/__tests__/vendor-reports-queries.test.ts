import { afterEach, describe, expect, it, vi } from "vitest"
import {
  defaultVendorReportsRange,
  ninetyDaysAgoIso,
  todayIso,
} from "@/components/vendor/reports/vendor-reports-queries"

afterEach(() => {
  vi.useRealTimers()
})

describe("vendor reports default ranges", () => {
  it("use UTC calendar days so the server prefetch key matches the browser key", () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date("2026-12-03T00:30:00Z"))
    expect(todayIso()).toBe("2026-12-03")
    expect(defaultVendorReportsRange()).toEqual({ from: "2026-09-03", to: "2026-12-03" })
    expect(ninetyDaysAgoIso()).toBe("2026-09-04")
  })

  it("do not shift across a daylight-saving change", () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date("2026-03-09T03:30:00Z"))
    expect(defaultVendorReportsRange()).toEqual({ from: "2025-12-09", to: "2026-03-09" })
    expect(ninetyDaysAgoIso()).toBe("2025-12-09")
  })
})
