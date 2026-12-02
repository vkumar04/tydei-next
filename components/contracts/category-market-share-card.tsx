"use client"

import { useQuery } from "@tanstack/react-query"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { Progress } from "@/components/ui/progress"
import { Skeleton } from "@/components/ui/skeleton"
import { formatCurrency, formatPercent } from "@/lib/formatting"
import { getCategoryMarketShareForVendor } from "@/lib/actions/cog/category-market-share"
import { queryKeys } from "@/lib/query-keys"

const UNCATEGORIZED_FOOTNOTE_THRESHOLD = 0.05

export function CategoryMarketShareCard({
  vendorId,
  contractId,
}: {
  vendorId: string
  contractId?: string
}) {
  const { data, isLoading } = useQuery({
    queryKey: queryKeys.contracts.categoryMarketShare(vendorId, contractId),
    queryFn: () =>
      getCategoryMarketShareForVendor({ vendorId, contractId }),
  })

  if (isLoading) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Market Share by Category</CardTitle>
        </CardHeader>
        <CardContent>
          <Skeleton className="h-24 w-full" />
        </CardContent>
      </Card>
    )
  }
  if (!data) return null

  const { rows, uncategorizedSpend, totalVendorSpend } = data

  if (totalVendorSpend === 0) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Market Share by Category</CardTitle>
          <CardDescription>
            No spend recorded for this vendor at this facility in the
            last 12 months.
          </CardDescription>
        </CardHeader>
      </Card>
    )
  }

  if (rows.length === 0) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Market Share by Category</CardTitle>
          <CardDescription>
            This vendor has{" "}
            <span className="font-semibold text-foreground">
              {formatCurrency(totalVendorSpend)}
            </span>{" "}
            of spend in the last 12 months, but none of the COG records
            are categorized — so we can&apos;t compute share by
            category. Categorize the COG import (or remap items to
            categories) and this card will populate.
          </CardDescription>
        </CardHeader>
      </Card>
    )
  }

  const uncategorizedRatio =
    totalVendorSpend > 0 ? uncategorizedSpend / totalVendorSpend : 0
  const showUncategorizedFootnote =
    uncategorizedRatio > UNCATEGORIZED_FOOTNOTE_THRESHOLD

  return (
    <Card>
      <CardHeader>
        <CardTitle>Market Share by Category</CardTitle>
        <CardDescription>
          Vendor&apos;s share of facility spend in each product category
          (trailing 12 months, computed from COG).
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {rows.map((row) => {
          const meetingCommitment =
            row.commitmentPct != null && row.sharePct >= row.commitmentPct
          return (
            <div key={row.category} className="space-y-1">
              <div className="flex items-baseline justify-between gap-3 text-sm">
                <span className="font-medium">{row.category}</span>
                <span className="tabular-nums">
                  <span className="font-semibold">{formatPercent(row.sharePct)}</span>
                  {row.commitmentPct != null && (
                    <span
                      className={
                        meetingCommitment
                          ? "text-emerald-600"
                          : "text-amber-600"
                      }
                    >
                      {" "}
                      / {formatPercent(row.commitmentPct)} commitment
                    </span>
                  )}
                  <span className="text-muted-foreground">
                    {" "}
                    · {formatCurrency(row.vendorSpend)} of{" "}
                    {formatCurrency(row.categoryTotal)}
                  </span>
                </span>
              </div>
              <Progress value={Math.min(100, row.sharePct)} />
              <p className="text-[11px] text-muted-foreground">
                {row.competingVendors === 1
                  ? "Sole supplier in this category"
                  : `${row.competingVendors} vendors competing`}
                {row.commitmentPct != null &&
                  (meetingCommitment
                    ? ` · meeting commitment`
                    : ` · ${formatPercent(row.commitmentPct - row.sharePct)} short of commitment`)}
              </p>
            </div>
          )
        })}
        {showUncategorizedFootnote && (
          <p className="border-t pt-2 text-[11px] text-amber-700 dark:text-amber-400">
            Plus {formatCurrency(uncategorizedSpend)} un-categorized (
            {(uncategorizedRatio * 100).toFixed(0)}% of vendor total) —
            shares above only reflect categorized spend. Run COG
            categorization to capture the full footprint.
          </p>
        )}
      </CardContent>
    </Card>
  )
}
