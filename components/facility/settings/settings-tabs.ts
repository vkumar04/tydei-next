export const PERSONAL_SETTINGS_TABS = [
  { value: "my-account", label: "My Account" },
] as const

export const ORG_SETTINGS_TABS = [
  { value: "profile", label: "Profile" },
  { value: "notifications", label: "Notifications" },
  { value: "billing", label: "Billing" },
  { value: "members", label: "Members" },
  { value: "access", label: "Facility Access" },
  { value: "alerts", label: "Alerts" },
  { value: "account", label: "Account" },
  { value: "facilities", label: "Facilities" },
  { value: "connections", label: "Connections" },
  { value: "vendors", label: "Vendors" },
  { value: "categories", label: "Categories" },
  { value: "features", label: "Features" },
  { value: "ai-credits", label: "AI Credits" },
] as const

export type SettingsTab =
  | (typeof PERSONAL_SETTINGS_TABS)[number]["value"]
  | (typeof ORG_SETTINGS_TABS)[number]["value"]

export function resolveSettingsTab(
  requested: string | null | undefined,
  canManageSettings: boolean,
): SettingsTab {
  const allowed: readonly { value: SettingsTab }[] = canManageSettings
    ? [...PERSONAL_SETTINGS_TABS, ...ORG_SETTINGS_TABS]
    : PERSONAL_SETTINGS_TABS
  const match = allowed.find((t) => t.value === requested)
  if (match) return match.value
  return canManageSettings ? "profile" : "my-account"
}
