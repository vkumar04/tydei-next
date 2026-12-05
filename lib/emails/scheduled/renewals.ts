import "server-only"
import { prisma } from "@/lib/db"
import { contractsOwnedByFacility } from "@/lib/actions/contracts-auth"
import { contractsPrimaryOwnedByVendor } from "@/lib/actions/contracts-vendor-auth"
import { inForceContractWhere } from "@/lib/contracts/lifecycle-status"
import { formatCalendarDate } from "@/lib/formatting"
import { isEvergreen } from "@/lib/contracts/evergreen"
import { renewalReminderEmail } from "@/lib/emails/render"
import {
  loadFacilityAudiences,
  loadVendorAudiences,
  type EmailRecipient,
} from "@/lib/emails/scheduled/recipients"
import { claimId, type ClaimStore, type ScheduledEmailJob } from "@/lib/emails/scheduled/types"
import type { NotificationPreferences } from "@/lib/validators/settings"
import {
  DEFAULT_RENEWAL_REMINDER_DAYS,
  effectiveReminderDays,
} from "@/lib/renewals/alert-settings"

export { DEFAULT_RENEWAL_REMINDER_DAYS }
export const DEFAULT_RENEWAL_CHANNELS: readonly string[] = ["email"]
export const RENEWAL_EMAILS_PER_RECIPIENT = 5

const DAY_MS = 24 * 60 * 60 * 1000

export interface RenewalContract {
  id: string
  name: string
  expirationDate: Date
  counterpartyName: string | null
}

export interface RenewalSettings {
  days: readonly number[]
  channels: readonly string[]
}

export interface PlannedRenewal {
  contract: RenewalContract
  daysLeft: number
  threshold: number
  key: string
  alsoRecord: string[]
}

export function daysUntilExpiration(expirationDate: Date, now: Date): number {
  return Math.ceil((expirationDate.getTime() - now.getTime()) / DAY_MS)
}

export function renewalKey(contractId: string, expirationDate: Date, threshold: number): string {
  return `renewal:${contractId}:${expirationDate.toISOString()}:${threshold}`
}

export function renewalThresholds(settings: RenewalSettings): number[] {
  if (!settings.channels.includes("email")) return []
  return effectiveReminderDays(settings.days).sort((a, b) => a - b)
}

export function wantsRenewalEmail(prefs: NotificationPreferences): boolean {
  return prefs.emailEnabled && prefs.expiringContracts
}

export function withinLargestThreshold<T extends { expirationDate: Date }>(
  contracts: readonly T[],
  thresholds: Iterable<number>,
  now: Date,
): T[] {
  const largest = Math.max(0, ...thresholds)
  return contracts.filter((c) => daysUntilExpiration(c.expirationDate, now) <= largest)
}

function expiresWithin(now: Date, thresholds: Iterable<number>): Date {
  return new Date(now.getTime() + Math.max(0, ...thresholds) * DAY_MS)
}

export function planRenewal(
  contract: RenewalContract,
  thresholds: readonly number[],
  now: Date,
  isRecorded: (key: string) => boolean,
): PlannedRenewal | null {
  if (isEvergreen(contract.expirationDate)) return null
  const daysLeft = daysUntilExpiration(contract.expirationDate, now)
  if (daysLeft <= 0) return null
  const keyed = thresholds.map((t) => ({
    t,
    key: renewalKey(contract.id, contract.expirationDate, t),
  }))
  const recorded = keyed.filter(({ key }) => isRecorded(key)).map(({ t }) => t)
  const ceiling = recorded.length > 0 ? Math.min(...recorded) : Number.POSITIVE_INFINITY
  const crossed = keyed.filter(({ t, key }) => daysLeft <= t && t < ceiling && !isRecorded(key))
  if (crossed.length === 0) return null
  const [first, ...rest] = crossed
  return {
    contract,
    daysLeft,
    threshold: first.t,
    key: first.key,
    alsoRecord: rest.map((r) => r.key),
  }
}

export function planRenewalsForRecipient(
  contracts: readonly RenewalContract[],
  thresholds: readonly number[],
  now: Date,
  isRecorded: (key: string) => boolean,
  cap: number = RENEWAL_EMAILS_PER_RECIPIENT,
): PlannedRenewal[] {
  if (thresholds.length === 0) return []
  return [...contracts]
    .sort(
      (a, b) =>
        a.expirationDate.getTime() - b.expirationDate.getTime() || a.id.localeCompare(b.id),
    )
    .flatMap((c) => {
      const p = planRenewal(c, thresholds, now, isRecorded)
      return p ? [p] : []
    })
    .slice(0, cap)
}

async function loadRenewalSettings(userIds: string[]): Promise<Map<string, RenewalSettings>> {
  if (userIds.length === 0) return new Map()
  const rows = await prisma.renewalAlertSettings.findMany({
    where: { userId: { in: userIds } },
    select: { userId: true, renewalReminderDaysBefore: true, notifyChannels: true },
  })
  return new Map(
    rows.map((r) => [r.userId, { days: r.renewalReminderDaysBefore, channels: r.notifyChannels }]),
  )
}

function settingsFor(map: Map<string, RenewalSettings>, userId: string): RenewalSettings {
  return map.get(userId) ?? { days: DEFAULT_RENEWAL_REMINDER_DAYS, channels: DEFAULT_RENEWAL_CHANNELS }
}

function allKeys(contracts: readonly RenewalContract[], thresholds: Iterable<number>): string[] {
  const ts = [...thresholds]
  return contracts.flatMap((c) => ts.map((t) => renewalKey(c.id, c.expirationDate, t)))
}

function toJob(
  recipient: EmailRecipient,
  plan: PlannedRenewal,
  portal: "facility" | "vendor",
): ScheduledEmailJob {
  const { contract } = plan
  return {
    kind: "renewal",
    key: plan.key,
    recipientId: recipient.userId,
    to: recipient.email,
    alsoRecord: plan.alsoRecord,
    render: () =>
      renewalReminderEmail(
        {
          contractName: contract.name,
          contractId: contract.id,
          expirationDate: formatCalendarDate(contract.expirationDate),
          ...(portal === "facility"
            ? { vendorName: contract.counterpartyName, contractPath: `/dashboard/contracts/${contract.id}` }
            : { facilityName: contract.counterpartyName, contractPath: `/vendor/contracts/${contract.id}` }),
        },
        plan.daysLeft,
      ),
  }
}

function recipientJobs(
  recipient: EmailRecipient,
  contracts: readonly RenewalContract[],
  settings: Map<string, RenewalSettings>,
  claimed: Set<string>,
  now: Date,
  portal: "facility" | "vendor",
): ScheduledEmailJob[] {
  if (!wantsRenewalEmail(recipient.prefs)) return []
  const thresholds = renewalThresholds(settingsFor(settings, recipient.userId))
  return planRenewalsForRecipient(contracts, thresholds, now, (key) =>
    claimed.has(claimId(key, recipient.userId)),
  ).map((p) => toJob(recipient, p, portal))
}

function thresholdUniverse(
  recipients: readonly EmailRecipient[],
  settings: Map<string, RenewalSettings>,
): Set<number> {
  return new Set(recipients.flatMap((r) => renewalThresholds(settingsFor(settings, r.userId))))
}

export async function planFacilityRenewalEmails(
  now: Date,
  claims: ClaimStore,
): Promise<ScheduledEmailJob[]> {
  const audiences = await loadFacilityAudiences()
  const jobs: ScheduledEmailJob[] = []
  for (const audience of audiences) {
    const recipients = audience.recipients.filter((r) => wantsRenewalEmail(r.prefs))
    if (recipients.length === 0) continue
    const settings = await loadRenewalSettings(recipients.map((r) => r.userId))
    const universe = thresholdUniverse(recipients, settings)
    if (universe.size === 0) continue
    const rows = await prisma.contract.findMany({
      where: {
        AND: [
          contractsOwnedByFacility(audience.facilityId),
          inForceContractWhere(now),
          { expirationDate: { lte: expiresWithin(now, universe) } },
        ],
      },
      select: { id: true, name: true, expirationDate: true, vendor: { select: { name: true } } },
    })
    const contracts: RenewalContract[] = withinLargestThreshold(
      rows.map((c) => ({
        id: c.id,
        name: c.name,
        expirationDate: c.expirationDate,
        counterpartyName: c.vendor?.name ?? null,
      })),
      universe,
      now,
    )
    if (contracts.length === 0) continue
    const claimed = await claims.liveClaims(
      allKeys(contracts, universe),
      recipients.map((r) => r.userId),
    )
    for (const recipient of recipients) {
      jobs.push(...recipientJobs(recipient, contracts, settings, claimed, now, "facility"))
    }
  }
  return jobs
}

export async function planVendorRenewalEmails(
  now: Date,
  claims: ClaimStore,
): Promise<ScheduledEmailJob[]> {
  const audiences = await loadVendorAudiences()
  const jobs: ScheduledEmailJob[] = []
  for (const audience of audiences) {
    const recipients = audience.recipients.filter((r) => wantsRenewalEmail(r.prefs))
    if (recipients.length === 0) continue
    const settings = await loadRenewalSettings(recipients.map((r) => r.userId))
    for (const recipient of recipients) {
      const thresholds = renewalThresholds(settingsFor(settings, recipient.userId))
      if (thresholds.length === 0) continue
      const rows = await prisma.contract.findMany({
        where: {
          AND: [
            contractsPrimaryOwnedByVendor(audience.vendorId, recipient.divisionIds),
            inForceContractWhere(now),
            { expirationDate: { lte: expiresWithin(now, thresholds) } },
          ],
        },
        select: { id: true, name: true, expirationDate: true, facility: { select: { name: true } } },
      })
      const contracts: RenewalContract[] = withinLargestThreshold(
        rows.map((c) => ({
          id: c.id,
          name: c.name,
          expirationDate: c.expirationDate,
          counterpartyName: c.facility?.name ?? null,
        })),
        thresholds,
        now,
      )
      if (contracts.length === 0) continue
      const claimed = await claims.liveClaims(allKeys(contracts, thresholds), [recipient.userId])
      jobs.push(...recipientJobs(recipient, contracts, settings, claimed, now, "vendor"))
    }
  }
  return jobs
}
