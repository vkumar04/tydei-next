import type { NotificationPreferences } from "@/lib/validators/settings"

export const DEFAULT_NOTIFICATION_PREFS: NotificationPreferences = {
  expiringContracts: true,
  tierThresholds: true,
  rebateDue: true,
  paymentDue: true,
  offContract: true,
  pricingErrors: true,
  compliance: true,
  emailEnabled: true,
  inAppEnabled: true,
}

export function parseNotificationPrefs(
  metadata: string | null | undefined,
): NotificationPreferences {
  if (!metadata) return DEFAULT_NOTIFICATION_PREFS
  try {
    const parsed = JSON.parse(String(metadata))
    return { ...DEFAULT_NOTIFICATION_PREFS, ...parsed.notificationPrefs }
  } catch {
    return DEFAULT_NOTIFICATION_PREFS
  }
}
