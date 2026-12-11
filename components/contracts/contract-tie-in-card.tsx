"use client"

import { useQuery } from "@tanstack/react-query"
import Link from "next/link"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { formatCurrency, formatPercent } from "@/lib/formatting"
import { getContractTieInBundle } from "@/lib/actions/contracts/tie-in"
import { queryKeys } from "@/lib/query-keys"
import {
  BUNDLE_MODE_LABELS,
  bundleCountedThroughLabel,
  BUNDLE_STATUS_LABELS,
} from "@/lib/contracts/bundle-labels"

interface ContractTieInCardProps {
  contractId: string
}

export function ContractTieInCard({ contractId }: ContractTieInCardProps) {
  const { data, isLoading } = useQuery({
    queryKey: queryKeys.contracts.tieInBundle(contractId),
    queryFn: () => getContractTieInBundle(contractId),
  })

  if (isLoading) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Tie-In Bundle</CardTitle>
        </CardHeader>
        <CardContent>
          <Skeleton className="h-32 w-full" />
        </CardContent>
      </Card>
    )
  }

  if (!data?.bundle) {
    return null
  }

  const { id, status } = data.bundle
  const { summary, complianceMode } = status

  const statusVariant: "default" | "secondary" | "destructive" =
    summary.complianceStatus === "compliant"
      ? "default"
      : summary.complianceStatus === "partial"
        ? "secondary"
        : "destructive"

  const showWeight = complianceMode === "proportional"
  const showRebate = complianceMode === "cross_vendor"

  return (
    <Card>
      <CardHeader className="flex-row items-start justify-between space-y-0">
        <div>
          <CardTitle>Tie-In Bundle</CardTitle>
          <p className="text-xs text-muted-foreground pt-1">
            {BUNDLE_MODE_LABELS[complianceMode]}
            {bundleCountedThroughLabel(status.windowEnd)}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <Badge variant={statusVariant}>
            {BUNDLE_STATUS_LABELS[summary.complianceStatus]}
          </Badge>
          <Button variant="outline" size="sm" asChild>
            <Link href={`/dashboard/contracts/bundles/${id}`}>View bundle</Link>
          </Button>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-3">
          <div>
            <div className="text-xs text-muted-foreground">Bundle Spend</div>
            <div className="text-lg font-semibold tabular-nums">
              {formatCurrency(summary.totalSpend)}
            </div>
          </div>
          {summary.overallCompliancePercent != null && (
            <div>
              <div className="text-xs text-muted-foreground">Weighted Compliance</div>
              <div className="text-lg font-semibold tabular-nums">
                {formatPercent(summary.overallCompliancePercent, 1)}
              </div>
            </div>
          )}
          {summary.facilityBonus != null && (
            <div>
              <div className="text-xs text-muted-foreground">Facility Bonus</div>
              <div className="text-lg font-semibold tabular-nums">
                {formatCurrency(summary.facilityBonus)}
              </div>
            </div>
          )}
          <div>
            <div className="text-xs text-muted-foreground">Rebate Earned</div>
            <div className="text-lg font-semibold tabular-nums">
              {formatCurrency(summary.rebateEarned)}
            </div>
          </div>
        </div>

        <div className="space-y-2">
          <div className="text-xs font-medium text-muted-foreground uppercase">
            Bundle Members
          </div>
          <table className="w-full text-sm">
            <thead className="text-xs text-muted-foreground">
              <tr className="border-b">
                <th className="py-2 text-left font-medium">Member</th>
                {showWeight && <th className="py-2 text-right font-medium">Weight</th>}
                <th className="py-2 text-right font-medium">Minimum</th>
                <th className="py-2 text-right font-medium">Spend</th>
                {showRebate && <th className="py-2 text-right font-medium">Rebate</th>}
                <th className="py-2 text-center font-medium">Status</th>
              </tr>
            </thead>
            <tbody>
              {status.members.map((m) => (
                <tr key={m.memberId} className="border-b last:border-0 hover:bg-muted/30">
                  <td className="py-2">
                    {m.contractId ? (
                      <Link
                        href={`/dashboard/contracts/${m.contractId}`}
                        className="font-medium hover:underline"
                      >
                        {m.label}
                      </Link>
                    ) : (
                      <span className="font-medium">{m.label}</span>
                    )}
                    {m.countsAllPurchases ? (
                      <div className="text-xs font-normal text-muted-foreground">
                        No contract: all purchases at your facility count
                      </div>
                    ) : null}
                    {m.contractId && m.vendorName && (
                      <div className="text-xs text-muted-foreground">
                        {m.vendorName}
                      </div>
                    )}
                  </td>
                  {showWeight && (
                    <td className="py-2 text-right tabular-nums">
                      {formatPercent(m.weightPercent, 0)}
                    </td>
                  )}
                  <td className="py-2 text-right tabular-nums">
                    {m.minimumSpend > 0 ? formatCurrency(m.minimumSpend) : "—"}
                  </td>
                  <td className="py-2 text-right tabular-nums">
                    {formatCurrency(m.currentSpend)}
                  </td>
                  {showRebate && (
                    <td className="py-2 text-right tabular-nums">
                      {formatCurrency(m.rebate ?? 0)}
                    </td>
                  )}
                  <td className="py-2 text-center">
                    {m.compliant ? (
                      <Badge variant="default" className="text-xs">
                        Met
                      </Badge>
                    ) : (
                      <Badge variant="destructive" className="text-xs">
                        {formatCurrency(m.shortfall)} short
                      </Badge>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </CardContent>
    </Card>
  )
}
