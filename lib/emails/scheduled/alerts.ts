import "server-only"
import { prisma } from "@/lib/db"
import type { AlertType, Prisma } from "@/lib/generated/prisma/client"
import { excludeNonInboxAlerts, OPEN_ALERT_STATUSES } from "@/lib/alerts/alert-scope"
import { vendorAlertScope } from "@/lib/alerts/vendor-alert-scope"
import { alertNotificationEmail } from "@/lib/emails/render"
import type { AlertNotificationProps } from "@/emails/alert-notification"
import type { NotificationPreferences } from "@/lib/validators/settings"
import {
  loadFacilityAudiences,
  loadVendorAudiences,
  type EmailRecipient,
} from "@/lib/emails/scheduled/recipients"
import { claimId, type ClaimStore, type ScheduledEmailJob } from "@/lib/emails/scheduled/types"

export const ALERT_EMAILS_PER_RECIPIENT = 5

export const ALERT_TYPE_PREF: Partial<Record<AlertType, keyof NotificationPreferences>> = {
  tier_threshold: "tierThresholds",
  rebate_due: "rebateDue",
  payment_due: "paymentDue",
  off_contract: "offContract",
  pricing_error: "pricingErrors",
  compliance: "compliance",
}

export const EMAILABLE_ALERT_TYPES = Object.keys(ALERT_TYPE_PREF) as AlertType[]

const SEVERITY_RANK: Record<string, number> = { high: 0, medium: 1, low: 2 }

export interface AlertCandidate {
  id: string
  alertType: AlertType
  severity: string
  createdAt: Date
  metadata: unknown
}

export function wantsAlertEmail(prefs: NotificationPreferences, alertType: AlertType): boolean {
  const toggle = ALERT_TYPE_PREF[alertType]
  return Boolean(toggle && prefs.emailEnabled && prefs[toggle])
}

function metadataString(metadata: unknown, field: string): string | null {
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) return null
  const value = (metadata as Record<string, unknown>)[field]
  return typeof value === "string" && value.length > 0 ? value : null
}

export function alertEmailKey(
  portal: "facility" | "vendor",
  tenantId: string,
  alert: Pick<AlertCandidate, "id" | "metadata">,
): string {
  return `alert:${portal}:${tenantId}:${metadataString(alert.metadata, "dedupeKey") ?? alert.id}`
}

export function splitAlertsForRecipient<T extends AlertCandidate>(
  alerts: readonly T[],
  keyOf: (a: T) => string,
  isClaimed: (key: string) => boolean,
  cap: number = ALERT_EMAILS_PER_RECIPIENT,
): { picked: T[]; overCap: T[] } {
  const seen = new Set<string>()
  const ordered = [...alerts].sort(
    (a, b) =>
      (SEVERITY_RANK[a.severity] ?? 3) - (SEVERITY_RANK[b.severity] ?? 3) ||
      b.createdAt.getTime() - a.createdAt.getTime() ||
      a.id.localeCompare(b.id),
  )
  const picked: T[] = []
  const overCap: T[] = []
  for (const a of ordered) {
    const key = keyOf(a)
    if (seen.has(key) || isClaimed(key)) continue
    seen.add(key)
    if (picked.length < cap) picked.push(a)
    else overCap.push(a)
  }
  return { picked, overCap }
}

export function pickAlertsForRecipient<T extends AlertCandidate>(
  alerts: readonly T[],
  keyOf: (a: T) => string,
  isClaimed: (key: string) => boolean,
  cap: number = ALERT_EMAILS_PER_RECIPIENT,
): T[] {
  return splitAlertsForRecipient(alerts, keyOf, isClaimed, cap).picked
}

const NEW_ALERT_SELECT = {
  id: true,
  alertType: true,
  title: true,
  description: true,
  severity: true,
  actionLink: true,
  metadata: true,
  createdAt: true,
  facilityId: true,
  vendorId: true,
  contract: { select: { name: true } },
  vendor: { select: { name: true } },
} satisfies Prisma.AlertSelect

type NewAlertRow = Prisma.AlertGetPayload<{ select: typeof NEW_ALERT_SELECT }>

export const ALERT_LOOKBACK_MS = 24 * 60 * 60 * 1000

function newAlertWhere(now: Date): Prisma.AlertWhereInput {
  return {
    createdAt: { gte: new Date(now.getTime() - ALERT_LOOKBACK_MS) },
    status: { in: [...OPEN_ALERT_STATUSES] },
    alertType: { in: EMAILABLE_ALERT_TYPES },
  }
}

function facilityAlertProps(a: NewAlertRow): AlertNotificationProps {
  return {
    title: a.title,
    description: a.description,
    severity: a.severity,
    alertType: a.alertType,
    actionLink: a.actionLink,
    contractName: a.contract?.name ?? metadataString(a.metadata, "contract_name"),
    vendorName: a.vendor?.name ?? metadataString(a.metadata, "vendor_name"),
  }
}

function vendorAlertProps(a: NewAlertRow): AlertNotificationProps {
  return {
    title: a.title,
    description: a.description,
    severity: a.severity,
    alertType: a.alertType,
    actionLink: a.actionLink,
    contractName: a.contract?.name ?? null,
    facilityName: metadataString(a.metadata, "facility_name"),
  }
}

async function jobsFor(
  recipient: EmailRecipient,
  alerts: readonly NewAlertRow[],
  keyOf: (a: NewAlertRow) => string,
  claimed: Set<string>,
  claims: ClaimStore,
  toProps: (a: NewAlertRow) => AlertNotificationProps,
): Promise<ScheduledEmailJob[]> {
  const wanted = alerts.filter((a) => wantsAlertEmail(recipient.prefs, a.alertType))
  const { picked, overCap } = splitAlertsForRecipient(wanted, keyOf, (key) =>
    claimed.has(claimId(key, recipient.userId)),
  )
  if (overCap.length > 0) {
    await claims.recordSkipped("alert", overCap.map(keyOf), recipient.userId)
  }
  return picked.map((a) => ({
    kind: "alert",
    key: keyOf(a),
    recipientId: recipient.userId,
    to: recipient.email,
    render: () => alertNotificationEmail(toProps(a)),
  }))
}

export async function planFacilityAlertEmails(
  now: Date,
  claims: ClaimStore,
): Promise<ScheduledEmailJob[]> {
  const rows = await prisma.alert.findMany({
    where: {
      ...newAlertWhere(now),
      portalType: "facility",
      facilityId: { not: null },
      AND: excludeNonInboxAlerts(),
    },
    select: NEW_ALERT_SELECT,
  })
  if (rows.length === 0) return []
  const byFacility = new Map<string, NewAlertRow[]>()
  for (const r of rows) {
    if (!r.facilityId) continue
    byFacility.set(r.facilityId, [...(byFacility.get(r.facilityId) ?? []), r])
  }
  const audiences = await loadFacilityAudiences([...byFacility.keys()])
  const jobs: ScheduledEmailJob[] = []
  for (const audience of audiences) {
    const alerts = byFacility.get(audience.facilityId) ?? []
    const keyOf = (a: NewAlertRow) => alertEmailKey("facility", audience.facilityId, a)
    const claimed = await claims.liveClaims(
      alerts.map(keyOf),
      audience.recipients.map((r) => r.userId),
    )
    for (const recipient of audience.recipients) {
      jobs.push(...(await jobsFor(recipient, alerts, keyOf, claimed, claims, facilityAlertProps)))
    }
  }
  return jobs
}

export async function planVendorAlertEmails(
  now: Date,
  claims: ClaimStore,
): Promise<ScheduledEmailJob[]> {
  const vendorRows = await prisma.alert.findMany({
    where: { ...newAlertWhere(now), portalType: "vendor", vendorId: { not: null } },
    select: { vendorId: true },
    distinct: ["vendorId"],
  })
  const vendorIds = vendorRows.flatMap((r) => (r.vendorId ? [r.vendorId] : []))
  if (vendorIds.length === 0) return []
  const audiences = await loadVendorAudiences(vendorIds)
  const jobs: ScheduledEmailJob[] = []
  for (const audience of audiences) {
    const keyOf = (a: NewAlertRow) => alertEmailKey("vendor", audience.vendorId, a)
    const visibleByRecipient = new Map<string, NewAlertRow[]>()
    for (const recipient of audience.recipients) {
      const visible = await prisma.alert.findMany({
        where: {
          ...newAlertWhere(now),
          AND: vendorAlertScope(audience.vendorId, recipient.divisionIds),
        },
        select: NEW_ALERT_SELECT,
      })
      visibleByRecipient.set(recipient.userId, visible)
    }
    const allKeys = [...visibleByRecipient.values()].flat().map(keyOf)
    const claimed = await claims.liveClaims(
      allKeys,
      audience.recipients.map((r) => r.userId),
    )
    for (const recipient of audience.recipients) {
      const visible = visibleByRecipient.get(recipient.userId) ?? []
      jobs.push(...(await jobsFor(recipient, visible, keyOf, claimed, claims, vendorAlertProps)))
    }
  }
  return jobs
}
