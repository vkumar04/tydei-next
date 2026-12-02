export type AlertSeverity = "low" | "medium" | "high"
export type AlertTypeValue =
  | "off_contract"
  | "expiring_contract"
  | "tier_threshold"
  | "rebate_due"
  | "payment_due"
  | "other"

export interface AlertForRanking {
  id: string
  severity: AlertSeverity
  alertType: AlertTypeValue | string
  dollarImpact?: number | null
  createdAt: Date
}

export interface RankedAlert extends AlertForRanking {
  priorityScore: number
}

const SEVERITY_WEIGHT: Record<AlertSeverity, number> = {
  high: 100,
  medium: 50,
  low: 15,
}

const TYPE_WEIGHT: Record<string, number> = {
  off_contract: 30,
  rebate_due: 25,
  expiring_contract: 20,
  tier_threshold: 15,
  payment_due: 25,
  other: 5,
}

export function computePriorityScore(
  alert: AlertForRanking,
  now: Date = new Date(),
): number {
  const severityPts = SEVERITY_WEIGHT[alert.severity]
  const typePts = TYPE_WEIGHT[alert.alertType] ?? TYPE_WEIGHT.other

  const dollar = alert.dollarImpact ?? 0
  const abs = Math.abs(dollar)
  let dollarPts = 0
  if (abs >= 100_000) dollarPts = 50
  else if (abs >= 25_000) dollarPts = 30
  else if (abs >= 5_000) dollarPts = 15
  else if (abs >= 500) dollarPts = 5

  const daysOld = (now.getTime() - alert.createdAt.getTime()) / (24 * 60 * 60 * 1000)
  const ageDecay = Math.min(30, Math.max(0, daysOld * 0.5))

  return severityPts + typePts + dollarPts - ageDecay
}

export function rankAlerts(
  alerts: AlertForRanking[],
  now: Date = new Date(),
): RankedAlert[] {
  return alerts
    .map((a) => ({ ...a, priorityScore: computePriorityScore(a, now) }))
    .sort((a, b) => {
      if (b.priorityScore !== a.priorityScore) return b.priorityScore - a.priorityScore
      return b.id.localeCompare(a.id)
    })
}
