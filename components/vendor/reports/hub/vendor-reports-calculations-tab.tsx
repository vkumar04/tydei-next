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
  if (!selectedContract) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Calculation Audit</CardTitle>
          <CardDescription>
            Select a contract to view the full rebate calculation audit
            trail.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Select onValueChange={onSelectContract}>
            <SelectTrigger className="w-full max-w-md">
              <SelectValue placeholder="Choose a contract..." />
            </SelectTrigger>
            <SelectContent>
              {contracts.map((c) => (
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

  if (isLoading || !data) {
    return <Skeleton className="h-[600px] rounded-xl" />
  }

  return <LedgerCalculationAudit data={data} onClear={onClear} spendBasis="contract" />
}
