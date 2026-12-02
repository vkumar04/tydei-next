"use client"

import { useQuery } from "@tanstack/react-query"
import { queryKeys } from "@/lib/query-keys"
import { useToastMutation } from "@/hooks/use-toast-mutation"
import {
  updateFacilityProfile,
  updateVendorProfile,
  updateNotificationPreferences,
  inviteTeamMember,
  removeTeamMember,
  updateTeamMemberRole,
  updateFeatureFlags,
  getVendorTeamMembers,
  inviteVendorTeamMember,
  updateMemberAccessTier,
  type FeatureFlagData,
} from "@/lib/actions/settings"
import { settingsQueries } from "@/hooks/settings-queries"
import { vendorSettingsQueries } from "@/hooks/vendor-settings-queries"
import type {
  UpdateFacilityProfileInput,
  UpdateVendorProfileInput,
  NotificationPreferences,
} from "@/lib/validators/settings"

export function useFacilityProfile(facilityId: string) {
  return useQuery(settingsQueries.facilityProfile(facilityId))
}

export function useUpdateFacilityProfile(facilityId: string) {
  return useToastMutation(
    (input: UpdateFacilityProfileInput) =>
      updateFacilityProfile(facilityId, input),
    { invalidate: [queryKeys.settings.facilityProfile(facilityId)] },
  )
}

export function useVendorProfile(vendorId: string) {
  return useQuery(vendorSettingsQueries.vendorProfile(vendorId))
}

export function useUpdateVendorProfile(vendorId: string) {
  return useToastMutation(
    (input: UpdateVendorProfileInput) => updateVendorProfile(vendorId, input),
    { invalidate: [queryKeys.settings.vendorProfile(vendorId)] },
  )
}

export function useNotificationPreferences(entityId: string) {
  return useQuery(settingsQueries.notificationPreferences(entityId))
}

export function useUpdateNotificationPreferences(entityId: string) {
  return useToastMutation(
    (prefs: NotificationPreferences) =>
      updateNotificationPreferences(entityId, prefs),
    { invalidate: [queryKeys.settings.notifications(entityId)] },
  )
}

export function useTeamMembers(orgId: string) {
  return useQuery(settingsQueries.teamMembers(orgId))
}

export function useInviteTeamMember(orgId: string) {
  return useToastMutation(
    async (input: { email: string; role: string }) => {
      const result = await inviteTeamMember({ organizationId: orgId, ...input })
      if (!result.ok) throw new Error(result.error)
    },
    { invalidate: [queryKeys.settings.team(orgId)] },
  )
}

export function useRemoveTeamMember(orgId: string) {
  return useToastMutation((memberId: string) => removeTeamMember(memberId), {
    invalidate: [queryKeys.settings.team(orgId)],
  })
}

export function useUpdateTeamMemberRole(orgId: string) {
  return useToastMutation(
    ({ memberId, role }: { memberId: string; role: string }) =>
      updateTeamMemberRole(memberId, role),
    { invalidate: [queryKeys.settings.team(orgId)] },
  )
}

export function useUpdateMemberAccessTier(orgId: string) {
  return useToastMutation(
    ({ memberId, tier }: { memberId: string; tier: string }) =>
      updateMemberAccessTier(memberId, tier),
    { invalidate: [queryKeys.settings.team(orgId)] },
  )
}

export function useFeatureFlags(facilityId: string) {
  return useQuery(settingsQueries.featureFlags(facilityId))
}

export function useUpdateFeatureFlags(facilityId: string) {
  return useToastMutation(
    (flags: Partial<FeatureFlagData>) => updateFeatureFlags(facilityId, flags),
    { invalidate: [queryKeys.settings.featureFlags(facilityId)] },
  )
}

export function useVendorTeamMembers(orgId: string) {
  return useQuery({
    queryKey: queryKeys.settings.team(orgId),
    queryFn: () => getVendorTeamMembers(orgId),
    enabled: !!orgId,
  })
}

export function useInviteVendorTeamMember(orgId: string) {
  return useToastMutation(
    async (input: { email: string; role: string; subRole: string }) => {
      const result = await inviteVendorTeamMember({ organizationId: orgId, ...input })
      if (!result.ok) throw new Error(result.error)
    },
    { invalidate: [queryKeys.settings.team(orgId)] },
  )
}
