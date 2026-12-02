"use server"

import { prisma } from "@/lib/db"
import { requireVendor } from "@/lib/actions/auth"
import { requireCan } from "@/lib/actions/auth-permissions"
import { logAudit } from "@/lib/audit"
import { serialize } from "@/lib/serialize"
import {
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

export async function getVendorRenewalAlertSettings(): Promise<RenewalAlertSettings> {
  const { user } = await requireVendor()

  const existing = await prisma.renewalAlertSettings.findUnique({
    where: { userId: user.id },
  })
  if (existing) {
    return serialize(existing) as unknown as RenewalAlertSettings
  }

  // read-only-guard-skip: lazy-materializes the caller's OWN default settings row on first read — a read-shaped action, not a tenant mutation the read-only tier governs (save* is the gated write path).
  const created = await prisma.renewalAlertSettings.create({
    data: {
      userId: user.id,
      renewalReminderDaysBefore: [180, 90, 30],
      expirationAlertDays: 60,
      includeUnderperformingContracts: true,
      includeOverperformingContracts: false,
      notifyChannels: ["email"],
    },
  })

  return serialize(created) as unknown as RenewalAlertSettings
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
      expirationAlertDays: validated.expirationAlertDays,
      includeUnderperformingContracts: validated.includeUnderperformingContracts,
      includeOverperformingContracts: validated.includeOverperformingContracts,
      notifyChannels: validated.notifyChannels,
    },
    update: {
      renewalReminderDaysBefore: validated.renewalReminderDaysBefore,
      expirationAlertDays: validated.expirationAlertDays,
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
      expirationAlertDays: validated.expirationAlertDays,
      notifyChannels: validated.notifyChannels,
    },
  })

  return serialize(row) as unknown as RenewalAlertSettings
}
