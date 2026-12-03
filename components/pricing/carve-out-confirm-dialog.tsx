"use client"

import { useState } from "react"
import { Loader2 } from "lucide-react"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import type { CarveOutNeedsConfirmation } from "@/lib/contracts/populate-carveout-terms"

export type CarveOutDecision = "create" | "discard"

interface Props {
  info: CarveOutNeedsConfirmation | null
  onDecide: (decision: CarveOutDecision) => Promise<void>
  onDismiss: () => void
}

export function carveOutConfirmationSummary(info: CarveOutNeedsConfirmation): string {
  const rate = `${(info.rate * 100).toFixed(2)}%`
  const count = info.carveOutSkuCount.toLocaleString()
  const scope = info.reasons.includes("uniform_rate")
    ? `Every one of the ${count} items in this price file carries the same carve-out rate, ${rate}.`
    : `${count} of ${info.pricedSkuCount.toLocaleString()} items in this price file carry one carve-out rate, ${rate}.`
  const tier = info.matchingTier
    ? ` That is also the rate of tier ${info.matchingTier.tierNumber} on "${info.matchingTier.termName}".`
    : ""
  return `${scope}${tier}`
}

export function CarveOutConfirmDialog({ info, onDecide, onDismiss }: Props) {
  const [pending, setPending] = useState<CarveOutDecision | null>(null)

  async function decide(decision: CarveOutDecision) {
    setPending(decision)
    try {
      await onDecide(decision)
    } finally {
      setPending(null)
    }
  }

  return (
    <Dialog
      open={info !== null}
      onOpenChange={(open) => {
        if (!open && pending === null) onDismiss()
      }}
    >
      <DialogContent data-testid="carve-out-confirm-dialog">
        <DialogHeader>
          <DialogTitle>Is this a carve-out?</DialogTitle>
          <DialogDescription>
            {info ? carveOutConfirmationSummary(info) : ""}
          </DialogDescription>
        </DialogHeader>
        <p className="text-sm text-muted-foreground">
          A carve-out term pays that rate on these items and takes their spend out of what the
          contract&apos;s other rebate terms pay on. No carve-out term has been created. The
          prices were imported either way.
        </p>
        <DialogFooter className="gap-2 sm:justify-between">
          <Button variant="ghost" onClick={onDismiss} disabled={pending !== null}>
            Decide later
          </Button>
          <div className="flex flex-col-reverse gap-2 sm:flex-row">
            <Button
              variant="outline"
              onClick={() => void decide("discard")}
              disabled={pending !== null}
            >
              {pending === "discard" ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
              Not a carve-out, clear the rate
            </Button>
            <Button onClick={() => void decide("create")} disabled={pending !== null}>
              {pending === "create" ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
              Create carve-out term
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
