import type { RankedAlert } from "@/lib/alerts/priority-ranker"

export interface DashboardAlertsDispatchInput {
  rankedAlerts: RankedAlert[]
  limit?: number
  includeTypes?: string[]
}

export interface DispatchedAlerts {
  top: RankedAlert[]
  moreCount: number
}

const DEFAULT_LIMIT = 5

export function dispatchDashboardAlerts(
  input: DashboardAlertsDispatchInput,
): DispatchedAlerts {
  const { rankedAlerts, limit = DEFAULT_LIMIT, includeTypes } = input

  const filtered =
    includeTypes && includeTypes.length > 0
      ? rankedAlerts.filter((a) => includeTypes.includes(a.alertType))
      : rankedAlerts

  const effectiveLimit = Math.max(0, limit)
  const top = filtered.slice(0, effectiveLimit)
  const moreCount = Math.max(0, filtered.length - top.length)

  return { top, moreCount }
}
