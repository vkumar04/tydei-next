"use client"

import { useState, useTransition } from "react"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { emailSchema } from "@/lib/validators/email"
import { ACCESS_TIERS, ACCESS_TIER_LABELS, type AccessTier } from "@/lib/auth/permissions"

export const DEFAULT_INVITE_ACCESS_TIER: AccessTier = "user"

interface InviteMemberDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  onInvite: (email: string, role: string, accessTier?: AccessTier) => Promise<boolean>
  roles: { value: string; label: string }[]
  defaultRole: string
  accessTierChoice?: boolean
}

export function InviteMemberDialog({
  open,
  onOpenChange,
  onInvite,
  roles,
  defaultRole,
  accessTierChoice = false,
}: InviteMemberDialogProps) {
  const [email, setEmail] = useState("")
  const [emailError, setEmailError] = useState<string | null>(null)
  const [role, setRole] = useState(defaultRole)
  const [accessTier, setAccessTier] = useState<AccessTier>(DEFAULT_INVITE_ACCESS_TIER)
  const [isPending, startTransition] = useTransition()

  function reset() {
    setEmail("")
    setEmailError(null)
    setRole(defaultRole)
    setAccessTier(DEFAULT_INVITE_ACCESS_TIER)
  }

  function handleOpenChange(next: boolean) {
    if (!next) reset()
    onOpenChange(next)
  }

  function handleInvite() {
    const parsed = emailSchema().safeParse(email)
    if (!parsed.success) {
      setEmailError(parsed.error.issues[0]?.message ?? "Enter a valid email address")
      return
    }
    setEmailError(null)
    startTransition(async () => {
      const sent = accessTierChoice
        ? await onInvite(parsed.data, role, accessTier)
        : await onInvite(parsed.data, role)
      if (sent) handleOpenChange(false)
    })
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Invite Team Member</DialogTitle>
          <DialogDescription>
            Send an invitation to join your team.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="invite-email">Email</Label>
            <Input
              id="invite-email"
              type="email"
              placeholder="team@example.com"
              value={email}
              aria-invalid={emailError ? true : undefined}
              aria-describedby={emailError ? "invite-email-error" : undefined}
              onChange={(e) => {
                setEmail(e.target.value)
                if (emailError) setEmailError(null)
              }}
            />
            {emailError ? (
              <p id="invite-email-error" className="text-xs text-destructive">
                {emailError}
              </p>
            ) : null}
          </div>
          <div className="space-y-2">
            <Label htmlFor="invite-role">Role</Label>
            <Select value={role} onValueChange={setRole}>
              <SelectTrigger id="invite-role">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {roles.map((r) => (
                  <SelectItem key={r.value} value={r.value}>
                    {r.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {accessTierChoice ? (
            <div className="space-y-2">
              <Label htmlFor="invite-access">Access</Label>
              <Select
                value={accessTier}
                onValueChange={(v) => {
                  const tier = ACCESS_TIERS.find((t) => t === v)
                  if (tier) setAccessTier(tier)
                }}
              >
                <SelectTrigger id="invite-access">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {ACCESS_TIERS.map((t) => (
                    <SelectItem key={t} value={t}>
                      {ACCESS_TIER_LABELS[t]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">
                Access is separate from role. A User (read-only) can view everything but cannot
                change anything.
              </p>
            </div>
          ) : null}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => handleOpenChange(false)} disabled={isPending}>
            Cancel
          </Button>
          <Button onClick={handleInvite} disabled={isPending || !email.trim()}>
            {isPending ? "Sending..." : "Send Invite"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
