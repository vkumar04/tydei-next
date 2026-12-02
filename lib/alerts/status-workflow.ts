export type AlertStatusValue = "new_alert" | "read" | "resolved" | "dismissed"

const ALLOWED_TRANSITIONS: Record<AlertStatusValue, AlertStatusValue[]> = {
  new_alert: ["read", "resolved", "dismissed"],
  read: ["resolved", "dismissed"],
  resolved: ["dismissed"],
  dismissed: [],
}

export interface TransitionAttempt {
  from: AlertStatusValue
  to: AlertStatusValue
}

export interface TransitionResult {
  allowed: boolean
  reason?: string
}

export function canTransition({
  from,
  to,
}: TransitionAttempt): TransitionResult {
  if (from === to) {
    return { allowed: false, reason: "no-op transition (from == to)" }
  }
  const allowed = ALLOWED_TRANSITIONS[from].includes(to)
  return allowed
    ? { allowed: true }
    : {
        allowed: false,
        reason: `Cannot transition from "${from}" to "${to}"`,
      }
}

export function filterTransitionable<
  T extends { status: AlertStatusValue; id: string },
>(alerts: T[], to: AlertStatusValue): T[] {
  return alerts.filter((a) => canTransition({ from: a.status, to }).allowed)
}

export interface StatusTransitionPatch {
  status: AlertStatusValue
  readAt?: Date | null
  resolvedAt?: Date | null
  dismissedAt?: Date | null
}

export function buildTransitionPatch(
  to: AlertStatusValue,
  now: Date = new Date(),
): StatusTransitionPatch {
  switch (to) {
    case "read":
      return { status: to, readAt: now }
    case "resolved":
      return { status: to, resolvedAt: now }
    case "dismissed":
      return { status: to, dismissedAt: now }
    case "new_alert":
      return { status: to, readAt: null, resolvedAt: null, dismissedAt: null }
  }
}
