import { describe, it, expect } from "vitest"
import { MAX_EXPIRING_WINDOW_DAYS, resolveExpiringWindowDays } from "@/lib/alerts/expiring-window"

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
    expect(
      resolveExpiringWindowDays([{ expirationAlertDays: -10, renewalReminderDaysBefore: [0, Number.NaN] }]),
    ).toBeUndefined()
  })

  it("clamps the derived window to at most 365 days", () => {
    expect(MAX_EXPIRING_WINDOW_DAYS).toBe(365)
    expect(
      resolveExpiringWindowDays([{ expirationAlertDays: 5_000, renewalReminderDaysBefore: [180] }]),
    ).toBe(365)
    expect(
      resolveExpiringWindowDays([{ expirationAlertDays: 0.5, renewalReminderDaysBefore: [] }]),
    ).toBeUndefined()
  })
})
