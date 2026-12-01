import { queryOptions } from "@tanstack/react-query"
import { queryKeys } from "@/lib/query-keys"
import { getVendorProfile } from "@/lib/actions/settings"
import { getVendorOperatingMode } from "@/lib/actions/connection-mode"

export const vendorSettingsQueries = {
  vendorProfile: (vendorId: string) =>
    queryOptions({
      queryKey: queryKeys.settings.vendorProfile(vendorId),
      queryFn: () => getVendorProfile(vendorId),
    }),
  vendorOperatingMode: (vendorId: string) =>
    queryOptions({
      queryKey: queryKeys.settings.vendorOperatingMode(vendorId),
      queryFn: () => getVendorOperatingMode(),
    }),
}
