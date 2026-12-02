import {
  canTransition,
  buildTransitionPatch,
  type AlertStatusValue,
  type StatusTransitionPatch,
} from "./status-workflow"

export interface AlertForBulkAction {
  id: string
  status: AlertStatusValue
}

export type BulkAlertAction = "mark_read" | "resolve" | "dismiss"

export interface BulkActionResultItem {
  alertId: string
  patch: StatusTransitionPatch
}

export interface SkippedAlertItem {
  alertId: string
  currentStatus: AlertStatusValue
  reason: string
}

export interface BulkActionPlan {
  action: BulkAlertAction
  toUpdate: BulkActionResultItem[]
  skipped: SkippedAlertItem[]
}

const ACTION_TO_STATUS: Record<BulkAlertAction, AlertStatusValue> = {
  mark_read: "read",
  resolve: "resolved",
  dismiss: "dismissed",
}

export function planBulkAction(input: {
  action: BulkAlertAction
  alerts: AlertForBulkAction[]
  now?: Date
}): BulkActionPlan {
  const targetStatus = ACTION_TO_STATUS[input.action]
  const now = input.now ?? new Date()

  const toUpdate: BulkActionResultItem[] = []
  const skipped: SkippedAlertItem[] = []

  for (const alert of input.alerts) {
    const check = canTransition({ from: alert.status, to: targetStatus })
    if (!check.allowed) {
      skipped.push({
        alertId: alert.id,
        currentStatus: alert.status,
        reason: check.reason ?? "Transition not allowed",
      })
      continue
    }
    toUpdate.push({
      alertId: alert.id,
      patch: buildTransitionPatch(targetStatus, now),
    })
  }

  return { action: input.action, toUpdate, skipped }
}

export function summarizeBulkPlan(plan: BulkActionPlan): {
  totalSelected: number
  willUpdate: number
  willSkip: number
} {
  return {
    totalSelected: plan.toUpdate.length + plan.skipped.length,
    willUpdate: plan.toUpdate.length,
    willSkip: plan.skipped.length,
  }
}
