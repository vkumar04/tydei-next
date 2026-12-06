"use client"

import { ArrowRightLeft } from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { MutateOnly } from "@/components/shared/auth/can"
import { useToastMutation } from "@/hooks/use-toast-mutation"
import { queryKeys } from "@/lib/query-keys"
import { setVendorRenewalStage } from "@/lib/actions/vendor-renewal-stage"
import type { ExpiringContract } from "@/lib/actions/renewals"
import {
  activeVendorRenewalStageOverride,
  effectiveVendorRenewalStage,
  VENDOR_RENEWAL_MANUAL_STAGES,
  VENDOR_RENEWAL_STAGE_LABEL,
  vendorRenewalStage,
  type VendorRenewalManualStage,
} from "@/lib/renewals/vendor-stages"

export function VendorRenewalStageMarker({ contract }: { contract: ExpiringContract }) {
  if (activeVendorRenewalStageOverride(contract) === null) return null
  return (
    <span className="text-xs text-muted-foreground">
      Set manually · Automatic: {VENDOR_RENEWAL_STAGE_LABEL[vendorRenewalStage(contract)]}
    </span>
  )
}

export function VendorRenewalStageMenu({ contract }: { contract: ExpiringContract }) {
  const move = useToastMutation(
    (stage: VendorRenewalManualStage | null) =>
      setVendorRenewalStage({ contractId: contract.id, stage }),
    {
      invalidate: [queryKeys.renewals.all],
      success: (result) =>
        result.ok && result.data.stage
          ? `Moved to ${VENDOR_RENEWAL_STAGE_LABEL[result.data.stage]}`
          : "Stage reset to automatic",
      error: "Couldn't move the contract. Please try again.",
    },
  )

  const current = effectiveVendorRenewalStage(contract)
  if (current === "expired") return null
  const manual = activeVendorRenewalStageOverride(contract) !== null

  return (
    <MutateOnly>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="sm"
            disabled={move.isPending}
            aria-label={`Move ${contract.name} to another renewal stage`}
          >
            <ArrowRightLeft className="h-4 w-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuLabel>Move to</DropdownMenuLabel>
          {VENDOR_RENEWAL_MANUAL_STAGES.filter((s) => s !== current).map((s) => (
            <DropdownMenuItem key={s} onSelect={() => move.mutate(s)}>
              {VENDOR_RENEWAL_STAGE_LABEL[s]}
            </DropdownMenuItem>
          ))}
          {manual ? (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => move.mutate(null)}>
                Reset to automatic
              </DropdownMenuItem>
            </>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>
    </MutateOnly>
  )
}
