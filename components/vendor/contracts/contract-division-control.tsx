"use client"

// read-only-guard-skip: the division select renders only with settings.manage (super tier); everyone else sees a badge

import { clientErrorMessage } from "@/lib/action-result"
import { useRouter } from "next/navigation"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { Badge } from "@/components/ui/badge"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { useCan } from "@/components/shared/auth/access-context"
import { queryKeys } from "@/lib/query-keys"
import {
  getAssignableVendorDivisions,
  setContractVendorDivision,
} from "@/lib/actions/vendor-divisions"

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
  const qc = useQueryClient()
  const canManage = useCan("settings.manage") && isPrimaryVendor

  const { data: assignable } = useQuery({
    queryKey: queryKeys.settings.assignableVendorDivisions(),
    queryFn: () => getAssignableVendorDivisions(),
    enabled: canManage,
  })
  const divisions = assignable?.divisions
  const canClear = assignable ? !assignable.restricted : false

  const save = useMutation({
    mutationFn: (vendorDivisionId: string | null) =>
      setContractVendorDivision({ contractId, vendorDivisionId }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.settings.vendorDivisions() })
      void qc.invalidateQueries({ queryKey: queryKeys.vendorContracts.detail(contractId) })
      void qc.invalidateQueries({ queryKey: queryKeys.vendorContracts.all })
      toast.success("Contract division updated")
      router.refresh()
    },
    onError: (err: unknown) => {
      const message = clientErrorMessage(err, "Unknown error")
      toast.error(`Failed to update contract division: ${message}`)
    },
  })

  if (!canManage || !divisions || divisions.length === 0) {
    if (!division) return null
    return (
      <Badge variant="outline" data-testid="contract-division-badge">
        Division: {division.name}
      </Badge>
    )
  }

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
          {divisions.map((d) => (
            <SelectItem key={d.id} value={d.id}>
              {d.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}
