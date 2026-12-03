"use client"

import { AccountProfileCard } from "@/components/shared/settings/account-profile-card"
import { NotificationsTab } from "@/components/facility/settings/tabs/notifications-tab"
import {
  useMyNotificationPreferences,
  useUpdateMyNotificationPreferences,
} from "@/hooks/use-settings"

export function MyAccountTab() {
  const prefs = useMyNotificationPreferences()
  const updatePrefs = useUpdateMyNotificationPreferences()
  return (
    <div className="space-y-6">
      <AccountProfileCard />
      <NotificationsTab
        prefsData={prefs.data}
        prefsIsLoading={prefs.isLoading}
        onSavePrefs={(p) => updatePrefs.mutate(p)}
        title="My notifications"
        description="Which alerts you want to hear about. These apply to your account only."
      />
    </div>
  )
}
