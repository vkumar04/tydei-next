export type AlertPriority = "high" | "medium" | "low"

export type AlertStatus = "new_alert" | "read" | "resolved" | "dismissed"

export type AlertSeverity = "low" | "medium" | "high"

export interface AlertSummaryInputRow {
  status: AlertStatus
  severity: AlertSeverity
  alertType: string
}

export interface AlertSummaryInput {
  alerts: AlertSummaryInputRow[]
}

export interface AlertSummary {
  totalUnresolved: number
  highPriority: number
  mediumPriority: number
  lowPriority: number
  byType: Record<string, number>
}

const UNRESOLVED_STATUSES: ReadonlySet<AlertStatus> = new Set<AlertStatus>([
  "new_alert",
  "read",
])

export function summarizeAlerts(input: AlertSummaryInput): AlertSummary {
  let totalUnresolved = 0
  let highPriority = 0
  let mediumPriority = 0
  let lowPriority = 0
  const byType: Record<string, number> = {}

  for (const row of input.alerts) {
    if (!UNRESOLVED_STATUSES.has(row.status)) continue

    totalUnresolved += 1

    if (row.severity === "high") highPriority += 1
    else if (row.severity === "medium") mediumPriority += 1
    else if (row.severity === "low") lowPriority += 1

    byType[row.alertType] = (byType[row.alertType] ?? 0) + 1
  }

  return {
    totalUnresolved,
    highPriority,
    mediumPriority,
    lowPriority,
    byType,
  }
}
