import { HydrationBoundary, dehydrate } from "@tanstack/react-query"
import { requireFacility } from "@/lib/actions/auth"
import { getCurrentAccessContext } from "@/lib/actions/auth-permissions"
import { can } from "@/lib/auth/permissions"
import { getQueryClient } from "@/lib/query/get-query-client"
import { SettingsClient } from "@/components/facility/settings/settings-client"
import { settingsQueries } from "@/hooks/settings-queries"

export default async function SettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>
}) {
  const { facility } = await requireFacility()
  const { tab } = await searchParams

  const ctx = await getCurrentAccessContext()
  const canManageSettings = ctx !== null && can("settings.view", ctx)
  const canManageMembers = ctx !== null && can("members.manage", ctx)

  const organizationId = facility.organizationId ?? ""
  const queryClient = getQueryClient()
  const prefetchCreditUsage = async () => {
    const credit = await queryClient.fetchQuery(
      settingsQueries.credits(facility.id, "facility"),
    )
    if (!credit?.id) return
    await Promise.all([
      queryClient.prefetchQuery(settingsQueries.usageHistory(credit.id)),
      queryClient.prefetchQuery(settingsQueries.usageBreakdown(credit.id)),
    ])
  }
  const orgPrefetches = canManageSettings
    ? [
        queryClient.prefetchQuery(settingsQueries.notificationPreferences(facility.id)),
        organizationId
          ? queryClient.prefetchQuery(settingsQueries.teamMembers(organizationId))
          : undefined,
        organizationId && canManageMembers
          ? queryClient.prefetchQuery(
              settingsQueries.pendingInvitations(organizationId, canManageMembers),
            )
          : undefined,
        queryClient.prefetchQuery(settingsQueries.featureFlags(facility.id)),
        queryClient.prefetchQuery(settingsQueries.connections(facility.id, "facility")),
        prefetchCreditUsage().catch(() => undefined),
      ]
    : []
  await Promise.all([
    queryClient.prefetchQuery(settingsQueries.facilityProfile(facility.id)),
    queryClient.prefetchQuery(settingsQueries.myNotificationPreferences()),
    ...orgPrefetches,
  ])

  return (
    <HydrationBoundary state={dehydrate(queryClient)}>
      <SettingsClient
        facilityId={facility.id}
        organizationId={organizationId}
        canManageSettings={canManageSettings}
        initialTab={typeof tab === "string" ? tab : undefined}
      />
    </HydrationBoundary>
  )
}
