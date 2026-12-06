"use client"

import { useQuery } from "@tanstack/react-query"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { Skeleton } from "@/components/ui/skeleton"
import { Button } from "@/components/ui/button"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { queryKeys } from "@/lib/query-keys"
import { getVendorRebateCalculationAudit } from "@/lib/actions/vendor-reports/audit-trail"
import { LedgerCalculationAudit } from "@/components/shared/reports/ledger-calculation-audit"
import type { VendorReportsContract } from "./vendor-reports-types"

export interface VendorReportsCalculationsTabProps {
  vendorId: string
  contracts: VendorReportsContract[]
  selectedContract: VendorReportsContract | null
  onSelectContract: (contractId: string) => void
}

export function VendorReportsCalculationsTab({
  vendorId,
  contracts,
  selectedContract,
  onSelectContract,
}: VendorReportsCalculationsTabProps) {
  const auditable = contracts.filter((c) => c.isPrimary)
  if (!selectedContract || !selectedContract.isPrimary) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Calculation Audit</CardTitle>
          <CardDescription>
            Select a contract to view the full rebate calculation audit
            trail. Only contracts where you are the primary vendor are
            listed.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Select onValueChange={onSelectContract}>
            <SelectTrigger className="w-full max-w-md">
              <SelectValue placeholder="Choose a contract..." />
            </SelectTrigger>
            <SelectContent>
              {auditable.map((c) => (
                <SelectItem key={c.id} value={c.id}>
                  {c.name} · {c.facilityName}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </CardContent>
      </Card>
    )
  }

  return (
    <CalculationsForContract
      vendorId={vendorId}
      contractId={selectedContract.id}
      onClear={() => onSelectContract("all")}
    />
  )
}

function CalculationsForContract({
  vendorId,
  contractId,
  onClear,
}: {
  vendorId: string
  contractId: string
  onClear: () => void
}) {
  const { data, isLoading } = useQuery({
    queryKey: queryKeys.vendorReports.audit(vendorId, contractId),
    queryFn: () => getVendorRebateCalculationAudit(contractId),
  })

  if (isLoading || data === undefined) {
    return <Skeleton className="h-[600px] rounded-xl" />
  }

  if (data === null) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Calculation Audit</CardTitle>
          <CardDescription>
            This contract&apos;s calculation audit is not available to you.
            The audit is shown only for contracts where you are the primary
            vendor.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Button variant="outline" size="sm" onClick={onClear}>
            Choose another contract
          </Button>
        </CardContent>
      </Card>
    )
  }

  return <LedgerCalculationAudit data={data} onClear={onClear} spendBasis="contract" />
}
