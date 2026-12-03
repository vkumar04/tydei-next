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

function readMetadata(metadata: string | null | undefined): Record<string, unknown> {
  if (!metadata) return {}
  try {
    const parsed: unknown = JSON.parse(String(metadata))
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {}
  } catch {
    return {}
  }
}

function userPrefsMap(meta: Record<string, unknown>): Record<string, unknown> {
  const map = meta.userNotificationPrefs
  return map && typeof map === "object" && !Array.isArray(map)
    ? (map as Record<string, unknown>)
    : {}
}

export function parseUserNotificationPrefs(
  metadata: string | null | undefined,
  userId: string,
): NotificationPreferences {
  const orgPrefs = parseNotificationPrefs(metadata)
  const own = userPrefsMap(readMetadata(metadata))[userId]
  if (!own || typeof own !== "object") return orgPrefs
  const merged: NotificationPreferences = { ...orgPrefs }
  for (const key of Object.keys(orgPrefs) as (keyof NotificationPreferences)[]) {
    const value = (own as Record<string, unknown>)[key]
    if (typeof value === "boolean") merged[key] = value
  }
  return merged
}

export function withUserNotificationPrefs(
  metadata: string | null | undefined,
  userId: string,
  prefs: NotificationPreferences,
): string {
  const meta = readMetadata(metadata)
  return JSON.stringify({
    ...meta,
    userNotificationPrefs: { ...userPrefsMap(meta), [userId]: prefs },
  })
}

export function withOrgNotificationPrefs(
  metadata: string | null | undefined,
  prefs: NotificationPreferences,
): string {
  return JSON.stringify({ ...readMetadata(metadata), notificationPrefs: prefs })
}
