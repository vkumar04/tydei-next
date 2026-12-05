import { redirect } from "next/navigation"
import { HydrationBoundary, dehydrate } from "@tanstack/react-query"
import { requireVendor } from "@/lib/actions/auth"
import { getCurrentAccessContext } from "@/lib/actions/auth-permissions"
import { can } from "@/lib/auth/permissions"
import { getQueryClient } from "@/lib/query/get-query-client"
import { settingsQueries } from "@/hooks/settings-queries"
import { vendorSettingsQueries } from "@/hooks/vendor-settings-queries"
import { VendorSettingsClient } from "@/components/vendor/settings/vendor-settings-client"

export default async function VendorSettingsPage() {
  const { vendor } = await requireVendor()

  const ctx = await getCurrentAccessContext()
  if (!ctx) {
    redirect("/vendor/dashboard")
  }

  const queryClient = getQueryClient()
  const creditsQuery = settingsQueries.credits(vendor.id, "vendor")
  if (!can("settings.view", ctx)) {
    await queryClient.prefetchQuery(settingsQueries.notificationPreferences(vendor.id))
  } else await Promise.all([
    queryClient.prefetchQuery(vendorSettingsQueries.vendorProfile(vendor.id)),
    queryClient.prefetchQuery(settingsQueries.notificationPreferences(vendor.id)),
    queryClient.prefetchQuery(settingsQueries.connections(vendor.id, "vendor")),
    queryClient.prefetchQuery(vendorSettingsQueries.vendorOperatingMode(vendor.id)),
    queryClient.prefetchQuery(creditsQuery).then(() => {
      const credit = queryClient.getQueryData(creditsQuery.queryKey)
      return credit
        ? Promise.all([
            queryClient.prefetchQuery(settingsQueries.usageHistory(credit.id)),
            queryClient.prefetchQuery(settingsQueries.usageBreakdown(credit.id)),
          ])
        : undefined
    }),
  ])

  return (
    <HydrationBoundary state={dehydrate(queryClient)}>
      <VendorSettingsClient
        vendorId={vendor.id}
        vendorName={vendor.name}
        organizationId={vendor.organizationId ?? ""}
      />
    </HydrationBoundary>
  )
}
