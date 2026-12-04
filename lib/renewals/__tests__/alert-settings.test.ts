import { describe, it, expect } from "vitest"
import {
  DEFAULT_RENEWAL_REMINDER_DAYS,
  RENEWAL_REMINDER_DAY_OPTIONS,
  RenewalAlertSettingsValidationError,
  offeredReminderDays,
  validateRenewalAlertSettings,
} from "../alert-settings"
import { CONTRACT_EXPIRING_WINDOW_DAYS } from "@/lib/contracts/lifecycle-status"

const baseInput = () => ({
  renewalReminderDaysBefore: [90, 60, 30],
  includeUnderperformingContracts: true,
  includeOverperformingContracts: false,
  notifyChannels: ["email", "in_app"] as const,
})

describe("renewal reminder options", () => {
  it("offers 30, 60 and 90 days only, all inside the expiring window", () => {
    expect([...RENEWAL_REMINDER_DAY_OPTIONS]).toEqual([90, 60, 30])
    for (const d of RENEWAL_REMINDER_DAY_OPTIONS) {
      expect(d).toBeLessThanOrEqual(CONTRACT_EXPIRING_WINDOW_DAYS)
    }
    expect([...DEFAULT_RENEWAL_REMINDER_DAYS]).toEqual([90, 30])
  })

  it("drops stored values that are no longer offered", () => {
    expect(offeredReminderDays([180, 90, 30])).toEqual([90, 30])
    expect(offeredReminderDays([365, 120])).toEqual([])
    expect(offeredReminderDays([30, 60, 30])).toEqual([60, 30])
  })
})

describe("validateRenewalAlertSettings", () => {
  it("accepts a well-formed happy-path input", () => {
    const result = validateRenewalAlertSettings(baseInput())
    expect(result.renewalReminderDaysBefore).toEqual([90, 60, 30])
    expect(result.includeUnderperformingContracts).toBe(true)
    expect(result.includeOverperformingContracts).toBe(false)
    expect(result.notifyChannels).toEqual(["email", "in_app"])
  })

  it("no longer carries an urgent expiration threshold", () => {
    const result = validateRenewalAlertSettings({ ...baseInput(), expirationAlertDays: 45 })
    expect(result).not.toHaveProperty("expirationAlertDays")
  })

  it("auto-sorts renewalReminderDaysBefore in descending order", () => {
    const result = validateRenewalAlertSettings({
      ...baseInput(),
      renewalReminderDaysBefore: [30, 90, 60],
    })
    expect(result.renewalReminderDaysBefore).toEqual([90, 60, 30])
  })

  it("rejects a reminder that is not 30, 60 or 90 days", () => {
    for (const bad of [180, 120, 45, 7, 365]) {
      expect(() =>
        validateRenewalAlertSettings({
          ...baseInput(),
          renewalReminderDaysBefore: [90, bad],
        }),
      ).toThrow(/one of 90, 60, 30/)
    }
  })

  it("deduplicates notifyChannels while preserving first-seen order", () => {
    const result = validateRenewalAlertSettings({
      ...baseInput(),
      notifyChannels: ["slack", "email", "slack", "in_app", "email"],
    })
    expect(result.notifyChannels).toEqual(["slack", "email", "in_app"])
  })

  it("rejects a non-object input", () => {
    expect(() => validateRenewalAlertSettings(null)).toThrow(
      RenewalAlertSettingsValidationError,
    )
    expect(() => validateRenewalAlertSettings("nope")).toThrow(
      RenewalAlertSettingsValidationError,
    )
    expect(() => validateRenewalAlertSettings([])).toThrow(
      RenewalAlertSettingsValidationError,
    )
  })

  it("rejects missing required fields", () => {
    expect(() => validateRenewalAlertSettings({})).toThrow(
      /renewalReminderDaysBefore/,
    )
    expect(() =>
      validateRenewalAlertSettings({
        renewalReminderDaysBefore: [30],
      }),
    ).toThrow(/includeUnderperformingContracts/)
  })

  it("rejects an empty renewalReminderDaysBefore array", () => {
    expect(() =>
      validateRenewalAlertSettings({
        ...baseInput(),
        renewalReminderDaysBefore: [],
      }),
    ).toThrow(/non-empty/)
  })

  it("rejects non-positive and non-integer reminder entries", () => {
    for (const bad of [0, -5, 1.5]) {
      expect(() =>
        validateRenewalAlertSettings({
          ...baseInput(),
          renewalReminderDaysBefore: [30, bad],
        }),
      ).toThrow(/positive integer/)
    }
  })

  it("rejects duplicate reminder entries", () => {
    expect(() =>
      validateRenewalAlertSettings({
        ...baseInput(),
        renewalReminderDaysBefore: [30, 90, 30],
      }),
    ).toThrow(/duplicate/)
  })

  it("rejects non-boolean include flags", () => {
    expect(() =>
      validateRenewalAlertSettings({
        ...baseInput(),
        includeUnderperformingContracts: "yes",
      }),
    ).toThrow(/includeUnderperformingContracts/)
    expect(() =>
      validateRenewalAlertSettings({
        ...baseInput(),
        includeOverperformingContracts: 1,
      }),
    ).toThrow(/includeOverperformingContracts/)
  })

  it("rejects unknown notifyChannels values", () => {
    expect(() =>
      validateRenewalAlertSettings({
        ...baseInput(),
        notifyChannels: ["email", "sms"],
      }),
    ).toThrow(/notifyChannels/)
  })

  it("rejects an empty notifyChannels array", () => {
    expect(() =>
      validateRenewalAlertSettings({
        ...baseInput(),
        notifyChannels: [],
      }),
    ).toThrow(/non-empty/)
  })

  it("attaches the offending field on RenewalAlertSettingsValidationError", () => {
    let caught: unknown = null
    try {
      validateRenewalAlertSettings({
        ...baseInput(),
        renewalReminderDaysBefore: [180],
      })
    } catch (err) {
      caught = err
    }
    expect(caught).toBeInstanceOf(RenewalAlertSettingsValidationError)
    expect(caught).toMatchObject({
      field: "renewalReminderDaysBefore",
      reason: expect.stringMatching(/one of 90, 60, 30/),
    })
  })
})
