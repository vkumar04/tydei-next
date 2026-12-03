"use client"

import { useState } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { Loader2 } from "lucide-react"
import { toast } from "sonner"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { getAICreditTierForAdmin, updateAICreditTier } from "@/lib/actions/admin/billing"
import { CREDIT_TIER_LIMITS } from "@/lib/ai/credit-tiers"
import { aiCreditTierFormState } from "@/components/admin/ai-credit-tier-state"
import type { CreditTierId } from "@/lib/generated/prisma/enums"
import { queryKeys } from "@/lib/query-keys"

const TIER_LABELS: Record<CreditTierId, string> = {
  starter: "Starter",
  professional: "Professional",
  enterprise: "Enterprise",
  unlimited: "Unlimited",
}

const TIER_ORDER: CreditTierId[] = ["starter", "professional", "enterprise", "unlimited"]

function credits(n: number): string {
  return n.toLocaleString("en-US")
}

interface AICreditTierDialogProps {
  entityType: "facility" | "vendor"
  target: { id: string; name: string } | null
  onOpenChange: (open: boolean) => void
}

export function AICreditTierDialog({ entityType, target, onOpenChange }: AICreditTierDialogProps) {
  return (
    <Dialog open={!!target} onOpenChange={onOpenChange}>
      <DialogContent>
        {target && (
          <AICreditTierForm
            key={`${entityType}:${target.id}`}
            entityType={entityType}
            target={target}
            onDone={() => onOpenChange(false)}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}

function AICreditTierForm({
  entityType,
  target,
  onDone,
}: {
  entityType: "facility" | "vendor"
  target: { id: string; name: string }
  onDone: () => void
}) {
  const qc = useQueryClient()
  const key = queryKeys.admin.aiCreditTier(entityType, target.id)
  const { data: current, isLoading, isError, refetch } = useQuery({
    queryKey: key,
    queryFn: () => getAICreditTierForAdmin({ entityId: target.id, entityType }),
  })
  const [picked, setPicked] = useState<CreditTierId | null>(null)

  const save = useMutation({
    mutationFn: async () => {
      const result = await updateAICreditTier({ entityId: target.id, entityType, tierId })
      if (!result.ok) throw new Error(result.error)
      return result.data
    },
    onSuccess: (data) => {
      void qc.invalidateQueries({ queryKey: key })
      toast.success(
        `${target.name}: ${TIER_LABELS[data.tierId]}, ${credits(data.monthlyCredits)} credits per month`,
      )
      onDone()
    },
    onError: (err) =>
      toast.error(err instanceof Error ? err.message : "Could not update the AI credit tier"),
  })
  const { notice, tierId, canSave } = aiCreditTierFormState({
    isLoading,
    isError,
    currentTierId: current?.tierId,
    picked,
    isSaving: save.isPending,
  })

  return (
    <>
      <DialogHeader>
        <DialogTitle>AI credits: {target.name}</DialogTitle>
        <DialogDescription>
          Saving sets the monthly allowance to the tier&apos;s limit. Credits already used this
          period are kept.
        </DialogDescription>
      </DialogHeader>
      <div className="space-y-4">
        {notice === "loading" ? (
          <p className="text-sm text-muted-foreground">Loading current allowance…</p>
        ) : notice === "error" ? (
          <div className="space-y-2 text-sm" role="alert">
            <p className="text-destructive">
              Could not load the current AI credit tier, so it cannot be changed right now.
            </p>
            <Button variant="outline" size="sm" onClick={() => void refetch()}>
              Try again
            </Button>
          </div>
        ) : notice === "current" && current ? (
          <div className="space-y-1 text-sm">
            <p>
              Current: {TIER_LABELS[current.tierId]}, {credits(current.monthlyCredits)} credits per
              month ({credits(current.usedCredits)} used, period {current.billingPeriodStart} to{" "}
              {current.billingPeriodEnd})
            </p>
            {current.overLimit && (
              <p className="text-destructive">
                The stored allowance is above the {TIER_LABELS[current.tierId]} limit of{" "}
                {credits(current.tierLimit)}. Save to bring it back to the limit.
              </p>
            )}
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">
            No AI credit account yet. Saving creates one for the current month.
          </p>
        )}
        <div className="space-y-2">
          <Label htmlFor="ai-credit-tier">Tier</Label>
          <Select
            value={tierId}
            onValueChange={(v) => setPicked(v as CreditTierId)}
            disabled={notice === "loading" || notice === "error"}
          >
            <SelectTrigger id="ai-credit-tier" aria-label="AI credit tier">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {TIER_ORDER.map((t) => (
                <SelectItem key={t} value={t}>
                  {TIER_LABELS[t]}: {credits(CREDIT_TIER_LIMITS[t])} credits per month
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>
      <DialogFooter>
        <Button variant="outline" onClick={onDone} disabled={save.isPending}>
          Cancel
        </Button>
        <Button onClick={() => save.mutate()} disabled={!canSave}>
          {save.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
          Save tier
        </Button>
      </DialogFooter>
    </>
  )
}
