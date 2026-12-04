"use server"

import { prisma } from "@/lib/db"
import { requireVendor } from "@/lib/actions/auth"
import { requireCan } from "@/lib/actions/auth-permissions"
import { logAudit } from "@/lib/audit"
import { serialize } from "@/lib/serialize"
import {
  DEFAULT_RENEWAL_REMINDER_DAYS,
  offeredReminderDays,
  validateRenewalAlertSettings,
  type RenewalAlertSettingsInput,
} from "@/lib/renewals/alert-settings"

export interface RenewalAlertSettings {
  id: string
  userId: string
  renewalReminderDaysBefore: number[]
  includeUnderperformingContracts: boolean
  includeOverperformingContracts: boolean
  notifyChannels: string[]
  createdAt: string
  updatedAt: string
}

export async function getVendorRenewalAlertSettings(): Promise<RenewalAlertSettings> {
  const { user } = await requireVendor()

  const existing = await prisma.renewalAlertSettings.findUnique({
    where: { userId: user.id },
  })
  if (existing) {
    return toRenewalAlertSettings(existing)
  }

  // read-only-guard-skip: lazy-materializes the caller's OWN default settings row on first read — a read-shaped action, not a tenant mutation the read-only tier governs (save* is the gated write path).
  const created = await prisma.renewalAlertSettings.create({
    data: {
      userId: user.id,
      renewalReminderDaysBefore: [...DEFAULT_RENEWAL_REMINDER_DAYS],
      includeUnderperformingContracts: true,
      includeOverperformingContracts: false,
      notifyChannels: ["email"],
    },
  })

  return toRenewalAlertSettings(created)
}

export async function saveVendorRenewalAlertSettings(
  input: RenewalAlertSettingsInput,
): Promise<RenewalAlertSettings> {
  const { user } = await requireVendor()

  await requireCan("settings.manage")

  const validated = validateRenewalAlertSettings(input)

  const row = await prisma.renewalAlertSettings.upsert({
    where: { userId: user.id },
    create: {
      userId: user.id,
      renewalReminderDaysBefore: validated.renewalReminderDaysBefore,
      includeUnderperformingContracts: validated.includeUnderperformingContracts,
      includeOverperformingContracts: validated.includeOverperformingContracts,
      notifyChannels: validated.notifyChannels,
    },
    update: {
      renewalReminderDaysBefore: validated.renewalReminderDaysBefore,
      includeUnderperformingContracts: validated.includeUnderperformingContracts,
      includeOverperformingContracts: validated.includeOverperformingContracts,
      notifyChannels: validated.notifyChannels,
    },
  })

  await logAudit({
    userId: user.id,
    action: "renewal.alert_settings_saved",
    entityType: "renewal_alert_settings",
    entityId: row.id,
    metadata: {
      reminderCount: validated.renewalReminderDaysBefore.length,
      notifyChannels: validated.notifyChannels,
    },
  })

  return toRenewalAlertSettings(row)
}

async function toRenewalAlertSettings(row: {
  id: string
  userId: string
  renewalReminderDaysBefore: number[]
  includeUnderperformingContracts: boolean
  includeOverperformingContracts: boolean
  notifyChannels: string[]
  createdAt: Date
  updatedAt: Date
}): Promise<RenewalAlertSettings> {
  const offered = offeredReminderDays(row.renewalReminderDaysBefore)
  return serialize({
    id: row.id,
    userId: row.userId,
    renewalReminderDaysBefore:
      offered.length > 0 ? offered : [...DEFAULT_RENEWAL_REMINDER_DAYS],
    includeUnderperformingContracts: row.includeUnderperformingContracts,
    includeOverperformingContracts: row.includeOverperformingContracts,
    notifyChannels: row.notifyChannels,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }) as unknown as RenewalAlertSettings
}
