import "server-only"
import { prisma } from "@/lib/db"
import { floorToHour } from "@/lib/dates/floor-to-hour"
import { dashboardInboxAlertWhere, loadDashboardKPISummary } from "@/lib/dashboard/kpi-summary"
import { offContractSpendYTD } from "@/lib/dashboard/off-contract-spend"
import { weeklyDigestEmail } from "@/lib/emails/render"
import type { WeeklyDigestProps } from "@/emails/weekly-digest"
import { loadFacilityAudiences } from "@/lib/emails/scheduled/recipients"
import { claimId, type ClaimStore, type ScheduledEmailJob } from "@/lib/emails/scheduled/types"

export const DIGEST_SEND_HOUR_UTC = 13
export const DIGEST_NEW_ALERT_DAYS = 7

const DAY_MS = 24 * 60 * 60 * 1000

export function digestDue(now: Date): boolean {
  return now.getUTCDay() === 1 && now.getUTCHours() >= DIGEST_SEND_HOUR_UTC
}

export function isoWeekKey(now: Date): string {
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()))
  const weekday = d.getUTCDay() || 7
  d.setUTCDate(d.getUTCDate() + 4 - weekday)
  const yearStart = Date.UTC(d.getUTCFullYear(), 0, 1)
  const week = Math.ceil(((d.getTime() - yearStart) / DAY_MS + 1) / 7)
  return `${d.getUTCFullYear()}-W${String(week).padStart(2, "0")}`
}

export function digestKey(facilityId: string, now: Date): string {
  return `digest:${facilityId}:${isoWeekKey(now)}`
}

export async function loadWeeklyDigestProps(
  facility: { id: string; name: string },
  now: Date,
): Promise<WeeklyDigestProps> {
  const [kpi, newAlerts] = await Promise.all([
    loadDashboardKPISummary(facility.id, floorToHour(now)),
    prisma.alert.count({
      where: {
        AND: [
          dashboardInboxAlertWhere(facility.id),
          { createdAt: { gte: new Date(now.getTime() - DIGEST_NEW_ALERT_DAYS * DAY_MS) } },
        ],
      },
    }),
  ])
  return {
    facilityName: facility.name,
    newAlerts,
    activeContracts: kpi.activeContractsCount,
    expiringContracts: kpi.expiringContractsCount,
    totalSpend: kpi.totalSpendYTD,
    rebatesEarned: kpi.totalRebatesEarnedYTD,
    offContractSpend: offContractSpendYTD(kpi),
  }
}

export async function planDigestEmails(
  now: Date,
  claims: ClaimStore,
): Promise<ScheduledEmailJob[]> {
  if (!digestDue(now)) return []
  const audiences = await loadFacilityAudiences()
  const jobs: ScheduledEmailJob[] = []
  for (const audience of audiences) {
    const recipients = audience.recipients.filter((r) => r.prefs.emailEnabled)
    if (recipients.length === 0) continue
    const key = digestKey(audience.facilityId, now)
    const claimed = await claims.liveClaims([key], recipients.map((r) => r.userId))
    const pending = recipients.filter((r) => !claimed.has(claimId(key, r.userId)))
    if (pending.length === 0) continue
    let props: Promise<WeeklyDigestProps> | null = null
    const loadProps = () => {
      props ??= loadWeeklyDigestProps(
        { id: audience.facilityId, name: audience.facilityName },
        now,
      )
      return props
    }
    for (const r of pending) {
      jobs.push({
        kind: "digest",
        key,
        recipientId: r.userId,
        to: r.email,
        render: async () => weeklyDigestEmail(await loadProps()),
      })
    }
  }
  return jobs
}
