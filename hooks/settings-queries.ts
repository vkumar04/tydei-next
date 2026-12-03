import { queryOptions } from "@tanstack/react-query"
import { queryKeys } from "@/lib/query-keys"
import {
  getFacilityProfile,
  getNotificationPreferences,
  getTeamMembers,
  getFeatureFlags,
  getMyNotificationPreferences,
  getPendingInvitations,
} from "@/lib/actions/settings"
import { getConnections } from "@/lib/actions/connections"
import {
  getAICredits,
  getAIUsageHistory,
  getAIUsageBreakdown,
} from "@/lib/actions/ai-credits"
import type { ConnectionStatus } from "@/lib/generated/prisma/client"

export const settingsQueries = {
  facilityProfile: (facilityId: string) =>
    queryOptions({
      queryKey: queryKeys.settings.facilityProfile(facilityId),
      queryFn: () => getFacilityProfile(facilityId),
    }),
  notificationPreferences: (entityId: string) =>
    queryOptions({
      queryKey: queryKeys.settings.notifications(entityId),
      queryFn: () => getNotificationPreferences(entityId),
    }),
  myNotificationPreferences: () =>
    queryOptions({
      queryKey: queryKeys.settings.myNotifications(),
      queryFn: () => getMyNotificationPreferences(),
    }),
  pendingInvitations: (orgId: string, enabled = true) =>
    queryOptions({
      queryKey: queryKeys.settings.pendingInvitations(orgId),
      queryFn: () => getPendingInvitations(orgId),
      enabled: enabled && !!orgId,
    }),
  teamMembers: (orgId: string) =>
    queryOptions({
      queryKey: queryKeys.settings.team(orgId),
      queryFn: () => getTeamMembers(orgId),
      enabled: !!orgId,
    }),
  featureFlags: (facilityId: string) =>
    queryOptions({
      queryKey: queryKeys.settings.featureFlags(facilityId),
      queryFn: () => getFeatureFlags(facilityId),
    }),
  connections: (
    entityId: string,
    type: "facility" | "vendor",
    status?: ConnectionStatus,
  ) =>
    queryOptions({
      queryKey: queryKeys.settings.connections(entityId),
      queryFn: () =>
        getConnections({
          ...(type === "facility" ? { facilityId: entityId } : { vendorId: entityId }),
          status,
        }),
    }),
  credits: (entityId: string, type: "facility" | "vendor") =>
    queryOptions({
      queryKey: queryKeys.ai.credits(entityId),
      queryFn: () =>
        getAICredits(
          type === "facility" ? { facilityId: entityId } : { vendorId: entityId },
        ),
    }),
  usageHistory: (creditId: string | undefined) =>
    queryOptions({
      queryKey: queryKeys.ai.usageHistory(creditId ?? ""),
      queryFn: () => getAIUsageHistory(creditId ?? ""),
      enabled: !!creditId,
    }),
  usageBreakdown: (creditId: string | undefined) =>
    queryOptions({
      queryKey: queryKeys.ai.breakdown(creditId ?? ""),
      queryFn: () => getAIUsageBreakdown(creditId ?? ""),
      enabled: !!creditId,
      staleTime: 60_000,
    }),
}
