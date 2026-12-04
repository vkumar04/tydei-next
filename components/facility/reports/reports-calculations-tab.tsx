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
import { getRebateCalculationAudit } from "@/lib/actions/reports/audit-trail"
import { queryKeys } from "@/lib/query-keys"
import { LedgerCalculationAudit } from "@/components/shared/reports/ledger-calculation-audit"
import type { ReportsContract } from "./reports-types"

export interface ReportsCalculationsTabProps {
  contracts: ReportsContract[]
  selectedContract: ReportsContract | null
  onSelectContract: (contractId: string) => void
}

export function ReportsCalculationsTab({
  contracts,
  selectedContract,
  onSelectContract,
}: ReportsCalculationsTabProps) {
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
                  {c.name} · {c.vendorName}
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
      contractId={selectedContract.id}
      onClear={() => onSelectContract("all")}
    />
  )
}

function CalculationsForContract({
  contractId,
  onClear,
}: {
  contractId: string
  onClear: () => void
}) {
  const { data, isLoading } = useQuery({
    queryKey: queryKeys.reports.audit(contractId),
    queryFn: () => getRebateCalculationAudit(contractId),
  })

  if (isLoading || !data) {
    return <Skeleton className="h-[600px] rounded-xl" />
  }

  return <LedgerCalculationAudit data={data} onClear={onClear} spendBasis="accrual" />
}
