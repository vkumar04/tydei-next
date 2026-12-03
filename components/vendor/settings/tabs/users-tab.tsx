"use client"

import { useState } from "react"
import { Mail, RotateCw, UserPlus, X } from "lucide-react"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Skeleton } from "@/components/ui/skeleton"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import {
  useCancelVendorInvitation,
  useInviteVendorTeamMember,
  useResendVendorInvitation,
  useVendorTeam,
} from "@/hooks/use-settings"
import {
  VENDOR_INVITE_ROLE_OPTIONS,
  type VendorInviteRole,
} from "@/lib/validators/vendor-team"
import { ACCESS_TIER_LABELS } from "@/lib/auth/permissions"
import { formatDate } from "@/lib/formatting"

export interface UsersTabProps {
  vendorId: string
  canManage: boolean
}

function roleLabel(role: string): string {
  return role.charAt(0).toUpperCase() + role.slice(1)
}

export function UsersTab({ vendorId, canManage }: UsersTabProps) {
  const team = useVendorTeam(vendorId)
  const invite = useInviteVendorTeamMember(vendorId)
  const resend = useResendVendorInvitation(vendorId)
  const cancel = useCancelVendorInvitation(vendorId)

  const [email, setEmail] = useState("")
  const [role, setRole] = useState<VendorInviteRole>("member")

  const submitInvite = () => {
    const trimmed = email.trim()
    if (!trimmed) return
    invite.mutate(
      { email: trimmed, role },
      {
        onSuccess: () => {
          setEmail("")
          setRole("member")
        },
      },
    )
  }

  const members = team.data?.members ?? []
  const invitations = team.data?.invitations ?? []

  return (
    <div className="space-y-6">
      {canManage ? (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <UserPlus className="size-4" /> Invite a teammate
            </CardTitle>
            <CardDescription>
              New teammates join with read-only access. A Super User can raise
              their access after they accept.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form
              className="grid gap-4 sm:grid-cols-[1fr_16rem_auto] sm:items-end"
              onSubmit={(e) => {
                e.preventDefault()
                submitInvite()
              }}
            >
              <div className="space-y-2">
                <Label htmlFor="vendor-invite-email">Email</Label>
                <Input
                  id="vendor-invite-email"
                  type="email"
                  placeholder="name@example.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="vendor-invite-role">Role</Label>
                <Select value={role} onValueChange={(v) => setRole(v as VendorInviteRole)}>
                  <SelectTrigger id="vendor-invite-role">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {VENDOR_INVITE_ROLE_OPTIONS.map((o) => (
                      <SelectItem key={o.value} value={o.value}>
                        {o.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <Button type="submit" disabled={invite.isPending || email.trim() === ""}>
                {invite.isPending ? "Sending..." : "Send invite"}
              </Button>
            </form>
          </CardContent>
        </Card>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle>Pending invitations</CardTitle>
          <CardDescription>
            Invitations expire 48 hours after they are sent. Resending one
            restarts the 48 hours.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {team.isLoading ? (
            <Skeleton className="h-24 w-full rounded-xl" />
          ) : invitations.length === 0 ? (
            <p className="text-sm text-muted-foreground">No pending invitations.</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Email</TableHead>
                  <TableHead>Role</TableHead>
                  <TableHead>Status</TableHead>
                  {canManage ? <TableHead className="text-right">Actions</TableHead> : null}
                </TableRow>
              </TableHeader>
              <TableBody>
                {invitations.map((inv) => (
                  <TableRow key={inv.id}>
                    <TableCell>
                      <span className="flex items-center gap-2">
                        <Mail className="size-3.5 text-muted-foreground" />
                        {inv.email}
                      </span>
                    </TableCell>
                    <TableCell>{roleLabel(inv.role)}</TableCell>
                    <TableCell>
                      {inv.expired ? (
                        <Badge variant="outline">Expired {formatDate(inv.expiresAt)}</Badge>
                      ) : (
                        <Badge variant="secondary">Expires {formatDate(inv.expiresAt)}</Badge>
                      )}
                    </TableCell>
                    {canManage ? (
                      <TableCell className="text-right">
                        <div className="flex justify-end gap-2">
                          <Button
                            variant="outline"
                            size="sm"
                            className="gap-1"
                            disabled={resend.isPending}
                            onClick={() => resend.mutate(inv.id)}
                          >
                            <RotateCw className="size-3.5" /> Resend
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            className="gap-1 text-destructive"
                            disabled={cancel.isPending}
                            onClick={() => cancel.mutate(inv.id)}
                          >
                            <X className="size-3.5" /> Cancel
                          </Button>
                        </div>
                      </TableCell>
                    ) : null}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Team members</CardTitle>
          <CardDescription>Everyone with access to your vendor portal.</CardDescription>
        </CardHeader>
        <CardContent>
          {team.isLoading ? (
            <Skeleton className="h-40 w-full rounded-xl" />
          ) : team.isError ? (
            <p className="text-sm text-destructive">Could not load your team.</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Member</TableHead>
                  <TableHead>Role</TableHead>
                  <TableHead>Access</TableHead>
                  <TableHead>Joined</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {members.map((m) => (
                  <TableRow key={m.id}>
                    <TableCell>
                      <p className="text-sm font-medium">{m.name}</p>
                      <p className="text-xs text-muted-foreground">{m.email}</p>
                    </TableCell>
                    <TableCell>
                      <Badge variant="outline">{roleLabel(m.role)}</Badge>
                    </TableCell>
                    <TableCell>
                      {ACCESS_TIER_LABELS[m.role === "owner" ? "super" : m.accessTier]}
                    </TableCell>
                    <TableCell className="text-sm text-muted-foreground">
                      {formatDate(m.joinedAt)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
