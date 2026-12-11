"use client"

import { clientErrorMessage } from "@/lib/action-result"
import { useState, useCallback } from "react"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Button } from "@/components/ui/button"
import {
  User,
  UserCircle,
  Bell,
  CreditCard,
  Users,
  Settings,
  Building2,
  Link2,
  ToggleLeft,
  Sparkles,
  Store,
  FolderTree,
  SlidersHorizontal,
  UserPlus,
  BellRing,
  ShieldCheck,
} from "lucide-react"
import {
  useFacilityProfile,
  useUpdateFacilityProfile,
  useNotificationPreferences,
  useUpdateNotificationPreferences,
  useTeamMembers,
  useInviteTeamMember,
  useRemoveTeamMember,
  useUpdateTeamMemberRole,
  useUpdateMemberAccessTier,
  useFeatureFlags,
  useUpdateFeatureFlags,
  usePendingInvitations,
  useResendTeamInvitation,
  useCancelTeamInvitation,
} from "@/hooks/use-settings"
import {
  useConnections,
  useSendConnectionInvite,
  useAcceptConnection,
  useRejectConnection,
  useRemoveConnection,
  useSetConnectionAutoActivate,
} from "@/hooks/use-connections"
import {
  useCredits,
  useUsageBreakdown,
  useUsageHistory,
} from "@/hooks/use-ai-credits"
import type { FeatureFlagData } from "@/lib/actions/settings"
import { toast } from "sonner"

import { ProfileTab } from "@/components/facility/settings/tabs/profile-tab"
import { NotificationsTab } from "@/components/facility/settings/tabs/notifications-tab"
import { BillingTab } from "@/components/facility/settings/tabs/billing-tab"
import { MembersTab } from "@/components/facility/settings/tabs/members-tab"
import { AccountTab } from "@/components/facility/settings/tabs/account-tab"
import { FacilitiesTab } from "@/components/facility/settings/tabs/facilities-tab"
import { ConnectionsTab } from "@/components/facility/settings/tabs/connections-tab"
import { FeaturesTab } from "@/components/facility/settings/tabs/features-tab"
import { AICreditsTab } from "@/components/facility/settings/tabs/ai-credits-tab"
import { VendorsTab } from "@/components/facility/settings/tabs/vendors-tab"
import { CategoriesTab } from "@/components/facility/settings/tabs/categories-tab"
import { AlertsTab } from "@/components/facility/settings/tabs/alerts-tab"
import { FacilityAssignmentTab } from "@/components/facility/settings/tabs/facility-assignment-tab"
import { MyAccountTab } from "@/components/facility/settings/tabs/my-account-tab"
import { useCan } from "@/components/shared/auth/access-context"
import {
  ORG_SETTINGS_TABS,
  PERSONAL_SETTINGS_TABS,
  resolveSettingsTab,
  type SettingsTab,
} from "@/components/facility/settings/settings-tabs"

const TAB_ICONS: Record<string, typeof User> = {
  "my-account": UserCircle,
  profile: User,
  notifications: Bell,
  billing: CreditCard,
  members: Users,
  access: ShieldCheck,
  alerts: BellRing,
  account: Settings,
  facilities: Building2,
  connections: Link2,
  vendors: Store,
  categories: FolderTree,
  features: ToggleLeft,
  "ai-credits": Sparkles,
}

interface SettingsClientProps {
  facilityId: string
  organizationId: string
  canManageSettings: boolean
  initialTab: string | undefined
}

function writeTabToUrl(tab: string) {
  const url = new URL(window.location.href)
  url.searchParams.set("tab", tab)
  window.history.replaceState(null, "", `${url.pathname}?${url.searchParams.toString()}`)
}

export function SettingsClient({
  facilityId,
  organizationId,
  canManageSettings,
  initialTab,
}: SettingsClientProps) {
  const canManageMembers = useCan("members.manage")
  const [activeTab, setActiveTabState] = useState<SettingsTab>(() =>
    resolveSettingsTab(initialTab, canManageSettings),
  )
  const profile = useFacilityProfile(facilityId)
  const facilityName = profile.data?.name ?? "Facility"

  const setActiveTab = useCallback(
    (value: string) => {
      const next = resolveSettingsTab(value, canManageSettings)
      setActiveTabState(next)
      writeTabToUrl(next)
    },
    [canManageSettings],
  )

  const tabs = canManageSettings
    ? [...PERSONAL_SETTINGS_TABS, ...ORG_SETTINGS_TABS]
    : PERSONAL_SETTINGS_TABS

  return (
    <div className="flex flex-col gap-6">
      <section className="rounded-xl border bg-card p-6 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-[11px] uppercase tracking-wider text-muted-foreground">
              <SlidersHorizontal className="h-3.5 w-3.5" />
              Workspace
            </div>
            <h1 className="text-balance text-2xl font-semibold leading-tight sm:text-3xl">
              {facilityName}
            </h1>
            <p className="text-sm text-muted-foreground">
              {canManageSettings
                ? "Manage your account, facility profile, team, connections, and feature access."
                : "Manage your name, password, and notification preferences."}
            </p>
          </div>
          {canManageMembers && canManageSettings ? (
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setActiveTab("members")}
                className="gap-2"
              >
                <UserPlus className="h-4 w-4" />
                Invite member
              </Button>
            </div>
          ) : null}
        </div>
      </section>

      <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-6">
        <TabsList className="flex h-auto group-data-[orientation=horizontal]/tabs:h-auto w-full flex-wrap justify-start gap-1 bg-muted/60 p-1">
          {tabs.map(({ value, label }) => {
            const Icon = TAB_ICONS[value] ?? Settings
            return (
              <TabsTrigger key={value} value={value} className="gap-2">
                <Icon className="h-4 w-4 hidden sm:inline" />
                {label}
              </TabsTrigger>
            )
          })}
        </TabsList>

        <TabsContent value="my-account" className="space-y-6">
          <MyAccountTab />
        </TabsContent>

        {canManageSettings ? (
          <OrgSettingsTabContents
            facilityId={facilityId}
            organizationId={organizationId}
            canManageMembers={canManageMembers}
            onSelectTab={setActiveTab}
          />
        ) : null}
      </Tabs>
    </div>
  )
}

interface OrgSettingsTabContentsProps {
  facilityId: string
  organizationId: string
  canManageMembers: boolean
  onSelectTab: (tab: string) => void
}

function OrgSettingsTabContents({
  facilityId,
  organizationId,
  canManageMembers,
  onSelectTab,
}: OrgSettingsTabContentsProps) {
  const [inviteOpen, setInviteOpen] = useState(false)
  const [inviteVendorDialogOpen, setInviteVendorDialogOpen] = useState(false)
  const [newInviteVendorName, setNewInviteVendorName] = useState("")
  const [newInviteMessage, setNewInviteMessage] = useState("")
  const profile = useFacilityProfile(facilityId)
  const updateProfile = useUpdateFacilityProfile(facilityId)
  const prefs = useNotificationPreferences(facilityId)
  const updatePrefs = useUpdateNotificationPreferences(facilityId)
  const team = useTeamMembers(organizationId)
  const invitations = usePendingInvitations(organizationId, canManageMembers)
  const inviteMember = useInviteTeamMember(organizationId)
  const resendInvitation = useResendTeamInvitation(organizationId)
  const cancelInvitation = useCancelTeamInvitation(organizationId)
  const removeMember = useRemoveTeamMember(organizationId)
  const updateRole = useUpdateTeamMemberRole(organizationId)
  const updateAccessTier = useUpdateMemberAccessTier(organizationId)
  const flags = useFeatureFlags(facilityId)
  const updateFlags = useUpdateFeatureFlags(facilityId)
  const connectionData = useConnections(facilityId, "facility")
  const sendInvite = useSendConnectionInvite(facilityId)
  const acceptConn = useAcceptConnection(facilityId)
  const rejectConn = useRejectConnection(facilityId)
  const removeConn = useRemoveConnection(facilityId)
  const setAutoActivate = useSetConnectionAutoActivate(facilityId)
  const creditsQuery = useCredits(facilityId, "facility")
  const usageQuery = useUsageHistory(creditsQuery.data?.id)
  const breakdownQuery = useUsageBreakdown(creditsQuery.data?.id)

  const pendingInvitationId = resendInvitation.isPending
    ? (resendInvitation.variables ?? null)
    : cancelInvitation.isPending
      ? (cancelInvitation.variables ?? null)
      : null

  const handleSendConnectionInvite = useCallback(() => {
    const name = newInviteVendorName.trim()
    if (!name) return
    sendInvite.mutate(
      {
        toEmail: "",
        toName: name,
        message: newInviteMessage || undefined,
      },
      {
        onSuccess: () => toast.success(`Connection invite sent to ${name}`),
        onError: (err) =>
          toast.error(
            clientErrorMessage(err, "Failed to send connection invite")
          ),
      }
    )
    setNewInviteVendorName("")
    setNewInviteMessage("")
    setInviteVendorDialogOpen(false)
  }, [newInviteVendorName, newInviteMessage, sendInvite])

  const handleUpdateFeatureFlags = useCallback(
    (flagData: Partial<FeatureFlagData>, message: string) => {
      updateFlags.mutate(flagData, {
        onSuccess: () => toast.success(message),
        onError: () => toast.error("Failed to update feature settings"),
      })
    },
    [updateFlags]
  )

  const handleInviteMember = useCallback(
    async (email: string, role: string, accessTier?: string): Promise<boolean> => {
      try {
        await inviteMember.mutateAsync({ email, role, accessTier })
        toast.success(`Invitation sent to ${email}`)
        return true
      } catch (err) {
        toast.error(clientErrorMessage(err, "Failed to send invitation"))
        return false
      }
    },
    [inviteMember],
  )

  return (
    <>
      <TabsContent value="profile" className="space-y-6">
        <ProfileTab
          profileData={profile.data}
          profileIsLoading={profile.isLoading}
          onSaveProfile={(data) => updateProfile.mutate(data)}
          isSavingProfile={updateProfile.isPending}
        />
      </TabsContent>

      <TabsContent value="notifications" className="space-y-6">
        <NotificationsTab
          prefsData={prefs.data}
          prefsIsLoading={prefs.isLoading}
          onSavePrefs={(p) => updatePrefs.mutate(p)}
          title="Organization notification defaults"
          description="The starting preferences for everyone in your organization. Each person can change their own under My Account."
        />
      </TabsContent>

      <TabsContent value="billing" className="space-y-6">
        <BillingTab
          creditsData={creditsQuery.data}
          creditsIsLoading={creditsQuery.isLoading}
          onViewCredits={() => onSelectTab("ai-credits")}
        />
      </TabsContent>

      <TabsContent value="members" className="space-y-6">
        <MembersTab
          teamData={team.data}
          teamIsLoading={team.isLoading}
          invitations={invitations.data}
          invitationsIsLoading={invitations.isLoading}
          inviteOpen={inviteOpen}
          onSetInviteOpen={setInviteOpen}
          onRemoveMember={(id) => removeMember.mutate(id)}
          onRoleChange={(id, role) => updateRole.mutate({ memberId: id, role })}
          onInviteMember={handleInviteMember}
          onResendInvitation={(id) => resendInvitation.mutate(id)}
          onCancelInvitation={(id) => cancelInvitation.mutate(id)}
          pendingInvitationId={pendingInvitationId}
          onAccessTierChange={(id, tier) =>
            updateAccessTier.mutate(
              { memberId: id, tier },
              {
                onSuccess: () => toast.success("Access level updated"),
                onError: (err) =>
                  toast.error(
                    clientErrorMessage(err, "Failed to update access level"),
                  ),
              },
            )
          }
        />
      </TabsContent>

      <TabsContent value="access" className="space-y-6">
        <FacilityAssignmentTab
          orgId={organizationId}
          canManage={canManageMembers}
        />
      </TabsContent>

      <TabsContent value="alerts" className="space-y-6">
        <AlertsTab />
      </TabsContent>

      <TabsContent value="account" className="space-y-6">
        <AccountTab
          profileData={profile.data}
          flagsData={flags.data}
          onUpdateFlags={handleUpdateFeatureFlags}
          onEditProfile={() => onSelectTab("profile")}
        />
      </TabsContent>

      <TabsContent value="facilities" className="space-y-6">
        <FacilitiesTab profileData={profile.data} />
      </TabsContent>

      <TabsContent value="connections" className="space-y-6">
        <ConnectionsTab
          connectionData={connectionData.data}
          connectionIsLoading={connectionData.isLoading}
          inviteVendorDialogOpen={inviteVendorDialogOpen}
          onSetInviteVendorDialogOpen={setInviteVendorDialogOpen}
          newInviteVendorName={newInviteVendorName}
          onSetNewInviteVendorName={setNewInviteVendorName}
          newInviteMessage={newInviteMessage}
          onSetNewInviteMessage={setNewInviteMessage}
          onSendInvite={handleSendConnectionInvite}
          onAcceptConnection={(id) =>
            acceptConn.mutate(id, {
              onError: (err) =>
                toast.error(clientErrorMessage(err, "Failed to accept")),
            })
          }
          onRejectConnection={(id) =>
            rejectConn.mutate(id, {
              onError: (err) =>
                toast.error(clientErrorMessage(err, "Failed to reject")),
            })
          }
          onSetAutoActivate={(connectionId, enabled) =>
            setAutoActivate.mutate({ connectionId, enabled })
          }
          onRemoveConnection={(id) =>
            removeConn.mutate(id, {
              onError: (err) =>
                toast.error(clientErrorMessage(err, "Failed to remove")),
            })
          }
        />
      </TabsContent>

      <TabsContent value="features" className="space-y-6">
        <FeaturesTab
          flagsData={flags.data}
          flagsIsLoading={flags.isLoading}
          onUpdateFlags={handleUpdateFeatureFlags}
        />
      </TabsContent>

      <TabsContent value="ai-credits" className="space-y-6">
        <AICreditsTab
          creditsData={creditsQuery.data}
          usageData={usageQuery.data}
          breakdownData={breakdownQuery.data}
        />
      </TabsContent>

      <TabsContent value="vendors" className="space-y-6">
        <VendorsTab />
      </TabsContent>

      <TabsContent value="categories" className="space-y-6">
        <CategoriesTab />
      </TabsContent>
    </>
  )
}
