"use client"

import { useQuery } from "@tanstack/react-query"
import { queryKeys } from "@/lib/query-keys"
import { useToastMutation } from "@/hooks/use-toast-mutation"
import type { ActionFailure } from "@/lib/action-result"
import {
  updateFacilityProfile,
  updateVendorProfile,
  updateNotificationPreferences,
  inviteTeamMember,
  removeTeamMember,
  updateTeamMemberRole,
  updateFeatureFlags,
  updateMemberAccessTier,
  updateMyNotificationPreferences,
  resendTeamInvitation,
  cancelTeamInvitation,
  type FeatureFlagData,
} from "@/lib/actions/settings"
import {
  cancelVendorInvitation,
  getVendorTeam,
  inviteVendorMember,
  resendVendorInvitation,
} from "@/lib/actions/vendor-team"
import type { VendorInviteRole } from "@/lib/validators/vendor-team"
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
    {
      invalidate: [queryKeys.settings.facilityProfile(facilityId)],
      success: "Facility profile saved",
      error: "Failed to save facility profile",
    },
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
    {
      invalidate: [queryKeys.settings.notifications(entityId)],
      success: "Notification preferences saved",
      error: "Failed to save notification preferences",
    },
  )
}

export function useMyNotificationPreferences() {
  return useQuery(settingsQueries.myNotificationPreferences())
}

export function useUpdateMyNotificationPreferences() {
  return useToastMutation(
    async (prefs: NotificationPreferences) => {
      const result = await updateMyNotificationPreferences(prefs)
      if (!result.ok) throw new Error(result.error)
    },
    {
      invalidate: [queryKeys.settings.myNotifications()],
      success: "Notification preferences saved",
      error: "Failed to save notification preferences",
    },
  )
}

export function usePendingInvitations(orgId: string, enabled: boolean) {
  return useQuery(settingsQueries.pendingInvitations(orgId, enabled))
}

export function useResendTeamInvitation(orgId: string) {
  return useToastMutation(
    async (invitationId: string) => {
      const result = await resendTeamInvitation(invitationId)
      if (!result.ok) throw new Error(result.error)
    },
    {
      invalidate: [queryKeys.settings.pendingInvitations(orgId)],
      success: "Invitation resent",
      error: "Failed to resend invitation",
    },
  )
}

export function useCancelTeamInvitation(orgId: string) {
  return useToastMutation(
    async (invitationId: string) => {
      const result = await cancelTeamInvitation(invitationId)
      if (!result.ok) throw new Error(result.error)
    },
    {
      invalidate: [queryKeys.settings.pendingInvitations(orgId)],
      success: "Invitation cancelled",
      error: "Failed to cancel invitation",
    },
  )
}

export function useTeamMembers(orgId: string) {
  return useQuery(settingsQueries.teamMembers(orgId))
}

export function useInviteTeamMember(orgId: string) {
  return useToastMutation(
    (input: { email: string; role: string; accessTier?: string }) =>
      inviteTeamMember({ organizationId: orgId, ...input }),
    {
      invalidate: [queryKeys.settings.team(orgId)],
      invalidateOnFailure: savedButNotEmailed,
    },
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

export function useVendorTeam(vendorId: string) {
  return useQuery({
    queryKey: queryKeys.settings.team(vendorId),
    queryFn: () => getVendorTeam(),
  })
}

export function useInviteVendorTeamMember(vendorId: string) {
  return useToastMutation(
    (input: { email: string; role: VendorInviteRole }) => inviteVendorMember(input),
    {
      invalidate: [queryKeys.settings.team(vendorId)],
      invalidateOnFailure: savedButNotEmailed,
      success: (r) => `Invitation sent to ${r.data.email}`,
      error: "Could not send the invitation.",
    },
  )
}

export function useResendVendorInvitation(vendorId: string) {
  return useToastMutation((invitationId: string) => resendVendorInvitation(invitationId), {
    invalidate: [queryKeys.settings.team(vendorId)],
    invalidateOnFailure: savedButNotEmailed,
    success: (r) => `Invitation resent to ${r.data.email}`,
    error: "Could not resend the invitation.",
  })
}

export function useCancelVendorInvitation(vendorId: string) {
  return useToastMutation((invitationId: string) => cancelVendorInvitation(invitationId), {
    invalidate: [queryKeys.settings.team(vendorId)],
    success: (r) => `Invitation to ${r.data.email} canceled`,
    error: "Could not cancel the invitation.",
  })
}

function savedButNotEmailed(failure: ActionFailure): boolean {
  return failure.code === "EMAIL_NOT_SENT"
}
