import { MAX_EXPIRATION_ALERT_DAYS } from "@/lib/renewals/alert-settings"

export const MAX_EXPIRING_WINDOW_DAYS = MAX_EXPIRATION_ALERT_DAYS

export interface ExpiringWindowSettingsRow {
  expirationAlertDays: number
  renewalReminderDaysBefore: number[]
}

export function resolveExpiringWindowDays(
  rows: ExpiringWindowSettingsRow[],
): number | undefined {
  let max: number | undefined
  for (const row of rows) {
    const thresholds = [
      row.expirationAlertDays,
      ...row.renewalReminderDaysBefore,
    ]
    for (const d of thresholds) {
      if (!Number.isFinite(d) || d <= 0) continue
      const days = Math.min(Math.floor(d), MAX_EXPIRING_WINDOW_DAYS)
      if (days <= 0) continue
      max = max === undefined ? days : Math.max(max, days)
    }
  }
  return max
}
