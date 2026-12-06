"use client"

// read-only-guard-skip: the division select renders only for a caller who can mutate (super with settings.manage, or a restricted user moving between their own divisions); everyone else sees a badge

import { useRouter } from "next/navigation"
import { useQuery } from "@tanstack/react-query"
import { toast } from "sonner"
import { Badge } from "@/components/ui/badge"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { useCan, useCanMutate } from "@/components/shared/auth/access-context"
import { useToastMutation } from "@/hooks/use-toast-mutation"
import { queryKeys } from "@/lib/query-keys"
import {
  getAssignableVendorDivisions,
  setContractVendorDivision,
} from "@/lib/actions/vendor-divisions"
import { contractDivisionControlState } from "@/lib/divisions/contract-division-move"

const NO_DIVISION = "__none__"

export function ContractDivisionControl({
  contractId,
  division,
  isPrimaryVendor,
}: {
  contractId: string
  division: { id: string; name: string } | null
  isPrimaryVendor: boolean
}) {
  const router = useRouter()
  const canMutate = useCanMutate()
  const canManageAll = useCan("settings.manage")
  const eligible = canMutate && isPrimaryVendor

  const { data: assignable } = useQuery({
    queryKey: queryKeys.settings.assignableVendorDivisions(),
    queryFn: () => getAssignableVendorDivisions(),
    enabled: eligible,
  })
  const state = contractDivisionControlState({
    canMutate,
    canManageAll,
    isPrimaryVendor,
    assignable,
    division,
  })

  const save = useToastMutation(
    (vendorDivisionId: string | null) =>
      setContractVendorDivision({ contractId, vendorDivisionId }),
    {
      invalidate: [
        queryKeys.settings.vendorDivisions(),
        queryKeys.vendorContracts.detail(contractId),
        queryKeys.vendorContracts.all,
      ],
      success: "Contract division updated",
      error: "Failed to update contract division",
      onSuccess: (result) => {
        if (result.data.refreshIncomplete) {
          toast.warning(
            "The division was updated, but purchase matching could not be refreshed. It will catch up on the next re-match.",
            { duration: 12_000 },
          )
        }
        router.refresh()
      },
    },
  )

  if (state.mode === "hidden") return null
  if (state.mode === "badge") {
    return (
      <Badge variant="outline" data-testid="contract-division-badge">
        Division: {state.division.name}
      </Badge>
    )
  }
  const { options, canClear } = state

  return (
    <div className="flex items-center gap-2">
      <span className="text-sm text-muted-foreground">Division</span>
      <Select
        value={division?.id ?? (canClear ? NO_DIVISION : "")}
        disabled={save.isPending}
        onValueChange={(value) =>
          save.mutate(value === NO_DIVISION ? null : value)
        }
      >
        <SelectTrigger
          size="sm"
          className="w-48"
          aria-label="Contract division"
        >
          <SelectValue placeholder="All divisions" />
        </SelectTrigger>
        <SelectContent>
          {canClear && <SelectItem value={NO_DIVISION}>All divisions</SelectItem>}
          {options.map((d) => (
            <SelectItem key={d.id} value={d.id}>
              {d.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}
