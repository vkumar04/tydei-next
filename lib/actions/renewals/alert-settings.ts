"use server"

import { prisma } from "@/lib/db"
import { requireFacility } from "@/lib/actions/auth"
import { requireCanMutate } from "@/lib/actions/auth-permissions"
import { logAudit } from "@/lib/audit"
import { serialize } from "@/lib/serialize"
import {
  DEFAULT_EXPIRATION_ALERT_DAYS,
  DEFAULT_RENEWAL_REMINDER_DAYS,
  effectiveReminderDays,
  validateRenewalAlertSettings,
  type RenewalAlertSettingsInput,
} from "@/lib/renewals/alert-settings"

export interface RenewalAlertSettings {
  id: string
  userId: string
  renewalReminderDaysBefore: number[]
  expirationAlertDays: number
  includeUnderperformingContracts: boolean
  includeOverperformingContracts: boolean
  notifyChannels: string[]
  createdAt: string
  updatedAt: string
}

export async function getRenewalAlertSettings(): Promise<RenewalAlertSettings> {
  const { user } = await requireFacility()

  const existing = await prisma.renewalAlertSettings.findUnique({
    where: { userId: user.id },
  })
  if (existing) {
    return toRenewalAlertSettings(existing)
  }

  // read-only-guard-skip: lazy-materializes the caller's OWN default settings row on first read — a read-shaped action, not a tenant mutation the read-only tier governs (mirrors getVendorRenewalAlertSettings).
  const created = await prisma.renewalAlertSettings.create({
    data: {
      userId: user.id,
      renewalReminderDaysBefore: [...DEFAULT_RENEWAL_REMINDER_DAYS],
      expirationAlertDays: DEFAULT_EXPIRATION_ALERT_DAYS,
      includeUnderperformingContracts: true,
      includeOverperformingContracts: false,
      notifyChannels: ["email"],
    },
  })

  return toRenewalAlertSettings(created)
}

export async function saveRenewalAlertSettings(
  input: RenewalAlertSettingsInput,
): Promise<RenewalAlertSettings> {
  const { user } = await requireFacility()
  await requireCanMutate()

  const validated = validateRenewalAlertSettings(input)

  const row = await prisma.renewalAlertSettings.upsert({
    where: { userId: user.id },
    create: {
      userId: user.id,
      renewalReminderDaysBefore: validated.renewalReminderDaysBefore,
      expirationAlertDays: validated.expirationAlertDays ?? DEFAULT_EXPIRATION_ALERT_DAYS,
      includeUnderperformingContracts: validated.includeUnderperformingContracts,
      includeOverperformingContracts: validated.includeOverperformingContracts,
      notifyChannels: validated.notifyChannels,
    },
    update: {
      renewalReminderDaysBefore: validated.renewalReminderDaysBefore,
      ...(validated.expirationAlertDays !== undefined
        ? { expirationAlertDays: validated.expirationAlertDays }
        : {}),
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
      expirationAlertDays: row.expirationAlertDays,
      notifyChannels: validated.notifyChannels,
    },
  })

  return toRenewalAlertSettings(row)
}

async function toRenewalAlertSettings(row: {
  id: string
  userId: string
  renewalReminderDaysBefore: number[]
  expirationAlertDays: number
  includeUnderperformingContracts: boolean
  includeOverperformingContracts: boolean
  notifyChannels: string[]
  createdAt: Date
  updatedAt: Date
}): Promise<RenewalAlertSettings> {
  return serialize({
    id: row.id,
    userId: row.userId,
    renewalReminderDaysBefore:
      effectiveReminderDays(row.renewalReminderDaysBefore),
    expirationAlertDays: row.expirationAlertDays,
    includeUnderperformingContracts: row.includeUnderperformingContracts,
    includeOverperformingContracts: row.includeOverperformingContracts,
    notifyChannels: row.notifyChannels,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }) as unknown as RenewalAlertSettings
}
