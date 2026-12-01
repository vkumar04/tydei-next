import { redirect } from "next/navigation"
import { HydrationBoundary, dehydrate } from "@tanstack/react-query"
import { requireFacility } from "@/lib/actions/auth"
import { getCurrentAccessContext } from "@/lib/actions/auth-permissions"
import { can } from "@/lib/auth/permissions"
import { getQueryClient } from "@/lib/query/get-query-client"
import { SettingsClient } from "@/components/facility/settings/settings-client"
import { settingsQueries } from "@/hooks/settings-queries"

export default async function SettingsPage() {
  const { facility } = await requireFacility()

  const ctx = await getCurrentAccessContext()
  if (!ctx || !can("settings.view", ctx)) {
    redirect("/dashboard")
  }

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
  await Promise.all([
    queryClient.prefetchQuery(settingsQueries.facilityProfile(facility.id)),
    queryClient.prefetchQuery(settingsQueries.notificationPreferences(facility.id)),
    organizationId
      ? queryClient.prefetchQuery(settingsQueries.teamMembers(organizationId))
      : undefined,
    queryClient.prefetchQuery(settingsQueries.featureFlags(facility.id)),
    queryClient.prefetchQuery(settingsQueries.connections(facility.id, "facility")),
    prefetchCreditUsage().catch(() => undefined),
  ])

  return (
    <HydrationBoundary state={dehydrate(queryClient)}>
      <SettingsClient facilityId={facility.id} organizationId={organizationId} />
    </HydrationBoundary>
  )
}
