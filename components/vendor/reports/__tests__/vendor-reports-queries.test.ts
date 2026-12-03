import { afterEach, describe, expect, it, vi } from "vitest"
import {
  defaultVendorReportsRange,
  ninetyDaysAgoIso,
  todayIso,
} from "@/components/vendor/reports/vendor-reports-queries"

const originalTz = process.env.TZ
const ZONES = ["UTC", "America/New_York", "America/Los_Angeles", "Pacific/Auckland", "Asia/Kolkata"]

afterEach(() => {
  vi.useRealTimers()
  process.env.TZ = originalTz
})

function inEveryZone(instant: string, check: () => void) {
  vi.useFakeTimers()
  vi.setSystemTime(new Date(instant))
  for (const zone of ZONES) {
    process.env.TZ = zone
    check()
  }
}

describe("vendor reports default ranges", () => {
  it("give the same UTC days in every timezone just after UTC midnight", () => {
    inEveryZone("2026-12-03T00:30:00Z", () => {
      expect(todayIso()).toBe("2026-12-03")
      expect(defaultVendorReportsRange()).toEqual({ from: "2026-09-03", to: "2026-12-03" })
      expect(ninetyDaysAgoIso()).toBe("2026-09-04")
    })
  })

  it("give the same UTC days in every timezone at a month end", () => {
    inEveryZone("2026-05-31T12:00:00Z", () => {
      expect(defaultVendorReportsRange()).toEqual({ from: "2026-03-03", to: "2026-05-31" })
      expect(ninetyDaysAgoIso()).toBe("2026-03-02")
    })
  })
})
