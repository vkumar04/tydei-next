import { NotificationSettings } from "@/components/facility/settings/notification-settings"
import { Skeleton } from "@/components/ui/skeleton"
import type { NotificationPreferences } from "@/lib/validators/settings"

export interface NotificationsTabProps {
  prefsData: NotificationPreferences | undefined
  prefsIsLoading: boolean
  onSavePrefs: (prefs: NotificationPreferences) => void
  title?: string
  description?: string
}

export function NotificationsTab({
  prefsData,
  prefsIsLoading,
  onSavePrefs,
  title,
  description,
}: NotificationsTabProps) {
  if (prefsIsLoading) return <Skeleton className="h-[400px] rounded-xl" />
  if (!prefsData) {
    return (
      <p className="text-sm text-muted-foreground">
        Notification preferences could not be loaded. Reload the page to try again.
      </p>
    )
  }
  return (
    <NotificationSettings
      preferences={prefsData}
      title={title}
      description={description}
      onSave={async (p) => {
        onSavePrefs(p)
      }}
    />
  )
}
