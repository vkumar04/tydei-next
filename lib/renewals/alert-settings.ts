export const RENEWAL_REMINDER_DAY_OPTIONS = [180, 90, 60, 30] as const

export type RenewalReminderDays = (typeof RENEWAL_REMINDER_DAY_OPTIONS)[number]

export const DEFAULT_RENEWAL_REMINDER_DAYS: readonly RenewalReminderDays[] = [180, 90, 30]

export const DEFAULT_EXPIRATION_ALERT_DAYS = 60

export const MAX_EXPIRATION_ALERT_DAYS = 365

const REMINDER_DAY_SET: ReadonlySet<number> = new Set(RENEWAL_REMINDER_DAY_OPTIONS)

export function isRenewalReminderDays(value: number): value is RenewalReminderDays {
  return REMINDER_DAY_SET.has(value)
}

export function offeredReminderDays(days: readonly number[]): RenewalReminderDays[] {
  return [...new Set(days.filter(isRenewalReminderDays))].sort((a, b) => b - a)
}

export function effectiveReminderDays(stored: readonly number[]): RenewalReminderDays[] {
  const offered = offeredReminderDays(stored)
  return offered.length > 0 ? offered : [...DEFAULT_RENEWAL_REMINDER_DAYS]
}

export interface RenewalAlertSettingsInput {
  renewalReminderDaysBefore: number[]
  expirationAlertDays?: number
  includeUnderperformingContracts: boolean
  includeOverperformingContracts: boolean
  notifyChannels: Array<"email" | "in_app" | "slack">
}

export interface ValidatedRenewalAlertSettings {
  renewalReminderDaysBefore: number[]
  expirationAlertDays?: number
  includeUnderperformingContracts: boolean
  includeOverperformingContracts: boolean
  notifyChannels: Array<"email" | "in_app" | "slack">
}

export class RenewalAlertSettingsValidationError extends Error {
  constructor(
    public field: string,
    public reason: string,
  ) {
    super(`Invalid alert settings: ${field} — ${reason}`)
    this.name = "RenewalAlertSettingsValidationError"
  }
}

const VALID_CHANNELS = ["email", "in_app", "slack"] as const
type NotifyChannel = (typeof VALID_CHANNELS)[number]

export function validateRenewalAlertSettings(
  input: unknown,
): ValidatedRenewalAlertSettings {
  if (input === null || typeof input !== "object" || Array.isArray(input)) {
    throw new RenewalAlertSettingsValidationError(
      "input",
      "expected an object",
    )
  }

  const record = input as Record<string, unknown>

  const reminders = validateReminders(record.renewalReminderDaysBefore)
  const expirationAlertDays = validateExpirationAlertDays(record.expirationAlertDays)
  const includeUnderperformingContracts = validateBoolean(
    record.includeUnderperformingContracts,
    "includeUnderperformingContracts",
  )
  const includeOverperformingContracts = validateBoolean(
    record.includeOverperformingContracts,
    "includeOverperformingContracts",
  )
  const notifyChannels = validateChannels(record.notifyChannels)

  return {
    renewalReminderDaysBefore: reminders,
    ...(expirationAlertDays !== undefined ? { expirationAlertDays } : {}),
    includeUnderperformingContracts,
    includeOverperformingContracts,
    notifyChannels,
  }
}

function validateReminders(value: unknown): number[] {
  if (value === undefined) {
    throw new RenewalAlertSettingsValidationError(
      "renewalReminderDaysBefore",
      "is required",
    )
  }
  if (!Array.isArray(value)) {
    throw new RenewalAlertSettingsValidationError(
      "renewalReminderDaysBefore",
      "must be an array",
    )
  }
  if (value.length === 0) {
    throw new RenewalAlertSettingsValidationError(
      "renewalReminderDaysBefore",
      "must be non-empty",
    )
  }
  const seen = new Set<number>()
  const result: number[] = []
  for (const entry of value) {
    if (typeof entry !== "number" || !Number.isInteger(entry) || entry <= 0) {
      throw new RenewalAlertSettingsValidationError(
        "renewalReminderDaysBefore",
        "each entry must be a positive integer",
      )
    }
    if (!isRenewalReminderDays(entry)) {
      throw new RenewalAlertSettingsValidationError(
        "renewalReminderDaysBefore",
        `each entry must be one of ${RENEWAL_REMINDER_DAY_OPTIONS.join(", ")}`,
      )
    }
    if (seen.has(entry)) {
      throw new RenewalAlertSettingsValidationError(
        "renewalReminderDaysBefore",
        "duplicate values are not allowed",
      )
    }
    seen.add(entry)
    result.push(entry)
  }

  return result.sort((a, b) => b - a)
}

function validateExpirationAlertDays(value: unknown): number | undefined {
  if (value === undefined) return undefined
  if (typeof value !== "number" || !Number.isInteger(value) || value <= 0) {
    throw new RenewalAlertSettingsValidationError(
      "expirationAlertDays",
      "must be a positive integer",
    )
  }
  if (value > MAX_EXPIRATION_ALERT_DAYS) {
    throw new RenewalAlertSettingsValidationError(
      "expirationAlertDays",
      `must be <= ${MAX_EXPIRATION_ALERT_DAYS}`,
    )
  }
  return value
}

function validateBoolean(value: unknown, field: string): boolean {
  if (value === undefined) {
    throw new RenewalAlertSettingsValidationError(field, "is required")
  }
  if (typeof value !== "boolean") {
    throw new RenewalAlertSettingsValidationError(field, "must be a boolean")
  }
  return value
}

function validateChannels(value: unknown): NotifyChannel[] {
  if (value === undefined) {
    throw new RenewalAlertSettingsValidationError(
      "notifyChannels",
      "is required",
    )
  }
  if (!Array.isArray(value)) {
    throw new RenewalAlertSettingsValidationError(
      "notifyChannels",
      "must be an array",
    )
  }
  if (value.length === 0) {
    throw new RenewalAlertSettingsValidationError(
      "notifyChannels",
      "must be non-empty",
    )
  }

  const validSet: ReadonlySet<string> = new Set(VALID_CHANNELS)
  const seen = new Set<NotifyChannel>()
  const result: NotifyChannel[] = []
  for (const entry of value) {
    if (typeof entry !== "string" || !validSet.has(entry)) {
      throw new RenewalAlertSettingsValidationError(
        "notifyChannels",
        `each entry must be one of ${VALID_CHANNELS.join(", ")}`,
      )
    }
    const channel = entry as NotifyChannel
    if (seen.has(channel)) continue
    seen.add(channel)
    result.push(channel)
  }

  return result
}
