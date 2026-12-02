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
      max = max === undefined ? d : Math.max(max, d)
    }
  }
  return max
}
