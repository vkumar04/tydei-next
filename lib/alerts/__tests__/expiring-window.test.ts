import { describe, it, expect } from "vitest"
import { resolveExpiringWindowDays } from "@/lib/alerts/expiring-window"

describe("resolveExpiringWindowDays (g-ae-alert-renewal-settings-window)", () => {
  it("is the largest saved threshold across the facility's members", () => {
    expect(
      resolveExpiringWindowDays([
        { expirationAlertDays: 60, renewalReminderDaysBefore: [90, 30] },
        { expirationAlertDays: 60, renewalReminderDaysBefore: [180, 90, 30] },
      ]),
    ).toBe(180)
  })

  it("leaves the default window when nobody has settings, and ignores bad values", () => {
    expect(resolveExpiringWindowDays([])).toBeUndefined()
    expect(
      resolveExpiringWindowDays([{ expirationAlertDays: 0, renewalReminderDaysBefore: [-5, 45] }]),
    ).toBe(45)
  })
})
