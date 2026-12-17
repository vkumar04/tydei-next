"use client"

import { bundleCountedThroughLabel } from "@/lib/contracts/bundle-labels"
import { useQuery } from "@tanstack/react-query"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Progress } from "@/components/ui/progress"
import { Skeleton } from "@/components/ui/skeleton"
import { CheckCircle2, XCircle } from "lucide-react"
import { formatCalendarDate, formatCurrency } from "@/lib/formatting"
import { bundleMinimumMetPctLabel } from "@/lib/contracts/bundle-labels"
import { vendorPerformanceQueries } from "./performance-queries"

export function VendorTieInMembershipsCard() {
  const { data, isLoading } = useQuery(
    vendorPerformanceQueries.tieInMemberships(),
  )

  if (isLoading) {
    return (
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Tie-In Bundle Memberships</CardTitle>
        </CardHeader>
        <CardContent>
          <Skeleton className="h-32 w-full" />
        </CardContent>
      </Card>
    )
  }
  if (!data || data.length === 0) return null

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">
          Tie-In Bundle Memberships ({data.length})
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-6">
        {data.map((bundle) => (
          <div key={bundle.id} className="rounded-lg border p-4 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h4 className="font-semibold">{bundle.title}</h4>
                <p className="text-xs text-muted-foreground">
                  {bundle.facilityBonusRate != null
                    ? `Bonus ${bundle.facilityBonusRate}% to facility when all members hit minimum`
                    : "No facility bonus"}
                  {bundle.effectiveStart ? ` · from ${formatCalendarDate(bundle.effectiveStart)}` : ""}
                  {bundle.effectiveEnd ? ` · through ${formatCalendarDate(bundle.effectiveEnd)}` : ""}
                  {bundleCountedThroughLabel(bundle.effectiveEnd)}
                </p>
              </div>
              {bundle.self.compliant ? (
                <Badge className="bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-0 gap-1">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  You met your minimum
                </Badge>
              ) : (
                <Badge className="bg-yellow-500/15 text-yellow-600 dark:text-yellow-400 border-0 gap-1">
                  <XCircle className="h-3.5 w-3.5" />
                  Below your minimum
                </Badge>
              )}
            </div>

            <div className="rounded-md border bg-muted/30 p-3">
              <div className="mb-2 flex items-center justify-between text-xs">
                <span className="font-semibold">
                  {bundle.self.vendorName}{" "}
                  <span className="text-muted-foreground font-normal">
                    @ {bundle.self.rebateContribution}% (you)
                  </span>
                </span>
                <span className="tabular-nums text-muted-foreground">
                  {formatCurrency(bundle.self.currentSpend)} /{" "}
                  {formatCurrency(bundle.self.minimumSpend)} (
                  {bundleMinimumMetPctLabel(
                    bundle.self.metPct,
                    bundle.self.compliant,
                  )}
                  )
                </span>
              </div>
              <Progress
                value={bundle.self.metPct}
                className={
                  bundle.self.compliant
                    ? "[&>div]:bg-emerald-500"
                    : bundle.self.metPct >= 75
                      ? "[&>div]:bg-yellow-500"
                      : "[&>div]:bg-red-500"
                }
              />
              <p className="mt-2 text-xs text-muted-foreground">
                {bundle.countsAllPurchases
                  ? "You have no contract with this facility for these dates, so all its purchases from you count."
                  : "Counts only purchases tagged to your own contracts with this facility."}
              </p>
            </div>

            <p className="text-xs text-muted-foreground">
              {bundle.membersTotal} member vendor{bundle.membersTotal === 1 ? "" : "s"} in this bundle.
              {bundle.facilityBonusRate != null
                ? " The facility bonus is paid only when every member meets its minimum, so it depends on the other members as well as on you."
                : ""}
            </p>
          </div>
        ))}
      </CardContent>
    </Card>
  )
}
