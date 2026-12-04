import { describe, it, expect } from "vitest"
import {
  DEFAULT_RENEWAL_REMINDER_DAYS,
  RENEWAL_REMINDER_DAY_OPTIONS,
  RenewalAlertSettingsValidationError,
  offeredReminderDays,
  validateRenewalAlertSettings,
} from "../alert-settings"

const baseInput = () => ({
  renewalReminderDaysBefore: [180, 90, 30],
  expirationAlertDays: 60,
  includeUnderperformingContracts: true,
  includeOverperformingContracts: false,
  notifyChannels: ["email", "in_app"] as const,
})

describe("renewal reminder options", () => {
  it("offers 180, 90, 60 and 30 days and defaults to 180 / 90 / 30", () => {
    expect([...RENEWAL_REMINDER_DAY_OPTIONS]).toEqual([180, 90, 60, 30])
    expect([...DEFAULT_RENEWAL_REMINDER_DAYS]).toEqual([180, 90, 30])
  })

  it("drops stored values that are no longer offered", () => {
    expect(offeredReminderDays([180, 90, 30])).toEqual([180, 90, 30])
    expect(offeredReminderDays([365, 120])).toEqual([])
    expect(offeredReminderDays([30, 60, 30])).toEqual([60, 30])
  })
})

describe("validateRenewalAlertSettings", () => {
  it("accepts a well-formed happy-path input", () => {
    const result = validateRenewalAlertSettings(baseInput())
    expect(result.renewalReminderDaysBefore).toEqual([180, 90, 30])
    expect(result.expirationAlertDays).toBe(60)
    expect(result.includeUnderperformingContracts).toBe(true)
    expect(result.includeOverperformingContracts).toBe(false)
    expect(result.notifyChannels).toEqual(["email", "in_app"])
  })

  it("carries the urgent expiration threshold when given and leaves it out when not", () => {
    expect(validateRenewalAlertSettings({ ...baseInput(), expirationAlertDays: 45 }).expirationAlertDays).toBe(45)
    const { expirationAlertDays: _omit, ...withoutThreshold } = baseInput()
    expect(validateRenewalAlertSettings(withoutThreshold)).not.toHaveProperty("expirationAlertDays")
  })

  it("rejects expirationAlertDays that are not positive integers or above 365", () => {
    for (const bad of [0, -1, 3.14]) {
      expect(() => validateRenewalAlertSettings({ ...baseInput(), expirationAlertDays: bad })).toThrow(
        /positive integer/,
      )
    }
    expect(() => validateRenewalAlertSettings({ ...baseInput(), expirationAlertDays: 400 })).toThrow(/<= 365/)
  })

  it("auto-sorts renewalReminderDaysBefore in descending order", () => {
    const result = validateRenewalAlertSettings({
      ...baseInput(),
      renewalReminderDaysBefore: [30, 90, 60],
    })
    expect(result.renewalReminderDaysBefore).toEqual([90, 60, 30])
  })

  it("rejects a reminder that is not 180, 90, 60 or 30 days", () => {
    for (const bad of [120, 45, 7, 365]) {
      expect(() =>
        validateRenewalAlertSettings({
          ...baseInput(),
          renewalReminderDaysBefore: [90, bad],
        }),
      ).toThrow(/one of 180, 90, 60, 30/)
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
        renewalReminderDaysBefore: [120],
      })
    } catch (err) {
      caught = err
    }
    expect(caught).toBeInstanceOf(RenewalAlertSettingsValidationError)
    expect(caught).toMatchObject({
      field: "renewalReminderDaysBefore",
      reason: expect.stringMatching(/one of 180, 90, 60, 30/),
    })
  })
})
