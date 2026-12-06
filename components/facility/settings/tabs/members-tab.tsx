import { useState } from "react"
import { ConfirmDialog } from "@/components/shared/forms/confirm-dialog"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { TeamTable } from "@/components/shared/settings/team-table"
import { InviteMemberDialog } from "@/components/shared/settings/invite-member-dialog"
import { Skeleton } from "@/components/ui/skeleton"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import {
  User,
  Shield,
  UserPlus,
} from "lucide-react"
import type { PendingInvitation, TeamMember } from "@/lib/actions/settings"
import { useCan } from "@/components/shared/auth/access-context"
import { formatDate } from "@/lib/formatting"
import { ACCESS_TIER_LABELS } from "@/lib/auth/permissions"

const TEAM_ROLES = [
  { value: "member", label: "Member" },
  { value: "admin", label: "Admin" },
]

const ROLE_LABELS: Record<string, string> = {
  member: "Member",
  admin: "Admin",
  owner: "Owner",
}

export interface MembersTabProps {
  teamData: TeamMember[] | undefined
  teamIsLoading: boolean
  invitations: PendingInvitation[] | undefined
  invitationsIsLoading: boolean
  inviteOpen: boolean
  onSetInviteOpen: (open: boolean) => void
  onRemoveMember: (id: string) => void
  onRoleChange: (id: string, role: string) => void
  onInviteMember: (email: string, role: string, accessTier?: string) => Promise<boolean>
  onResendInvitation: (id: string) => void
  onCancelInvitation: (id: string) => void
  pendingInvitationId: string | null
  onAccessTierChange?: (id: string, tier: string) => void
}

export function MembersTab({
  teamData,
  teamIsLoading,
  invitations,
  invitationsIsLoading,
  inviteOpen,
  onSetInviteOpen,
  onRemoveMember,
  onRoleChange,
  onInviteMember,
  onResendInvitation,
  onCancelInvitation,
  pendingInvitationId,
  onAccessTierChange,
}: MembersTabProps) {
  const canManageMembers = useCan("members.manage")
  const [pendingCancel, setPendingCancel] = useState<PendingInvitation | null>(null)
  return (
    <>
      <Card>
        <CardHeader>
          <div className="flex items-center justify-between">
            <div>
              <CardTitle>Team Members</CardTitle>
              <CardDescription>
                Manage users and their access levels
              </CardDescription>
            </div>
            {canManageMembers ? (
              <Button onClick={() => onSetInviteOpen(true)}>
                <UserPlus className="mr-2 h-4 w-4" />
                Invite Member
              </Button>
            ) : null}
          </div>
        </CardHeader>
        <CardContent>
          <div className="flex flex-wrap gap-4 mb-6 p-4 rounded-lg bg-muted/50">
            <div className="flex items-center gap-2">
              <Shield className="h-4 w-4 text-purple-500" />
              <span className="text-sm"><strong>Owner:</strong> Full control, assigned at org creation</span>
            </div>
            <div className="flex items-center gap-2">
              <Shield className="h-4 w-4 text-blue-500" />
              <span className="text-sm"><strong>Admin:</strong> Manage users &amp; settings</span>
            </div>
            <div className="flex items-center gap-2">
              <User className="h-4 w-4 text-green-500" />
              <span className="text-sm"><strong>Member:</strong> Standard access</span>
            </div>
            <div className="flex items-center gap-2">
              <User className="h-4 w-4 text-muted-foreground" />
              <span className="text-sm"><strong>Access</strong> is separate from role: a User (read-only) can view but not change anything</span>
            </div>
          </div>

          {teamIsLoading ? (
            <Skeleton className="h-[300px] rounded-xl" />
          ) : teamData ? (
            <TeamTable
              members={teamData}
              onRemove={onRemoveMember}
              onRoleChange={onRoleChange}
              isAdmin={canManageMembers}
              roles={TEAM_ROLES}
              onAccessTierChange={onAccessTierChange}
            />
          ) : null}
        </CardContent>
      </Card>

      {canManageMembers ? (
        <Card>
          <CardHeader>
            <CardTitle>Pending invitations</CardTitle>
            <CardDescription>
              Invitations that have not been accepted yet
            </CardDescription>
          </CardHeader>
          <CardContent>
            {invitationsIsLoading ? (
              <Skeleton className="h-24 rounded-xl" />
            ) : !invitations || invitations.length === 0 ? (
              <p className="text-sm text-muted-foreground">No pending invitations.</p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Email</TableHead>
                    <TableHead>Role</TableHead>
                    <TableHead>Access</TableHead>
                    <TableHead>Sent</TableHead>
                    <TableHead>Expires</TableHead>
                    <TableHead className="text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {invitations.map((inv) => (
                    <TableRow key={inv.id}>
                      <TableCell className="font-medium">{inv.email}</TableCell>
                      <TableCell>{ROLE_LABELS[inv.role] ?? inv.role}</TableCell>
                      <TableCell>{ACCESS_TIER_LABELS[inv.accessTier]}</TableCell>
                      <TableCell>{formatDate(inv.createdAt)}</TableCell>
                      <TableCell>
                        {inv.expired ? (
                          <Badge variant="outline">Expired</Badge>
                        ) : (
                          formatDate(inv.expiresAt)
                        )}
                      </TableCell>
                      <TableCell className="text-right">
                        <div className="flex justify-end gap-2">
                          <Button
                            variant="outline"
                            size="sm"
                            disabled={pendingInvitationId === inv.id}
                            aria-label={`Resend invitation to ${inv.email}`}
                            onClick={() => onResendInvitation(inv.id)}
                          >
                            Resend
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            disabled={pendingInvitationId === inv.id}
                            aria-label={`Cancel invitation to ${inv.email}`}
                            onClick={() => setPendingCancel(inv)}
                          >
                            Cancel
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>
      ) : null}

      <ConfirmDialog
        open={pendingCancel !== null}
        onOpenChange={(open) => {
          if (!open) setPendingCancel(null)
        }}
        title="Cancel invitation?"
        description={
          pendingCancel
            ? `${pendingCancel.email} will no longer be able to join with this invitation.`
            : ""
        }
        variant="destructive"
        isLoading={pendingCancel !== null && pendingInvitationId === pendingCancel.id}
        onConfirm={() => {
          if (pendingCancel) onCancelInvitation(pendingCancel.id)
          setPendingCancel(null)
        }}
      />

      <InviteMemberDialog
        open={inviteOpen}
        onOpenChange={onSetInviteOpen}
        onInvite={onInviteMember}
        roles={TEAM_ROLES}
        defaultRole="member"
        accessTierChoice
      />
    </>
  )
}
