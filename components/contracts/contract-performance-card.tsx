"use client"

import { keyedBy } from "@/lib/utils/keyed-list"
import { useQuery } from "@tanstack/react-query"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Progress } from "@/components/ui/progress"
import { formatDateRange, formatCurrency, formatPercent } from "@/lib/formatting"
import { Activity, AlertTriangle, PieChart, Target } from "lucide-react"
import { getContractPerformance } from "@/lib/actions/contracts/performance-read"
import { getCategoryMarketShareForVendor } from "@/lib/actions/cog/category-market-share"
import {
  getCarveOutRebateSummary,
  type CarveOutRebateSummary,
} from "@/lib/actions/contracts/carve-out"
import { queryKeys } from "@/lib/query-keys"
import { utilizationPaidShareNote } from "@/lib/contracts/term-tier-basis"
import { Scissors } from "lucide-react"

export function ContractPerformanceCard({
  contractId,
  vendorId,
  productCategory,
  productCategories,
  showProjections = true,
}: {
  contractId: string
  vendorId?: string
  productCategory?: string | null
  productCategories?: string[]
  showProjections?: boolean
}) {
  const { data, isLoading } = useQuery({
    queryKey: queryKeys.contracts.performance(contractId),
    queryFn: () => getContractPerformance(contractId),
  })

  const { data: shareData } = useQuery({
    queryKey: queryKeys.contracts.categoryMarketShare(vendorId, contractId),
    queryFn: () =>
      vendorId
        ? getCategoryMarketShareForVendor({ vendorId, contractId })
        : Promise.resolve(null),
    enabled: !!vendorId,
  })

  const { data: carveOut } = useQuery({
    queryKey: queryKeys.contracts.performanceCarveout(contractId),
    queryFn: () => getCarveOutRebateSummary(contractId),
  })

  if (isLoading || !data) return null
  const carveOutLineCount = carveOut?.carvedOutSkuCount ?? 0
  const hasCarveOut =
    !!carveOut &&
    carveOut.hasCarveOutTerm &&
    (carveOut.earned !== 0 || (carveOut.projected ?? 0) > 0 || carveOutLineCount > 0)
  const util = showProjections ? data.utilization : null
  const paidShareNote = util ? utilizationPaidShareNote(util.paidShare) : null
  if (!util && !data.renewalRisk && !vendorId && !hasCarveOut)
    return null

  const risk = data.renewalRisk

  const normalizeCategory = (s: string | null | undefined) =>
    (s ?? "").trim().toLowerCase()
  const targets =
    productCategories && productCategories.length > 0
      ? productCategories.map(normalizeCategory)
      : productCategory
        ? [normalizeCategory(productCategory)]
        : []
  const shareRows = shareData
    ? targets.length > 0
      ? targets
          .map((t) => ({
            target: t,
            row: shareData.rows.find(
              (r) => normalizeCategory(r.category) === t,
            ) ?? null,
          }))
      : shareData.rows.slice(0, 1).map((r) => ({ target: normalizeCategory(r.category), row: r }))
    : []
  const anyShareRow = shareRows.find((s) => s.row != null)?.row ?? null

  const riskBadgeVariant =
    risk?.riskLevel === "high"
      ? "destructive"
      : risk?.riskLevel === "medium"
        ? "secondary"
        : "outline"

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Activity className="h-4 w-4" /> Contract performance
        </CardTitle>
        <CardDescription>
          Rebate utilization, market share, and renewal risk at a glance.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {util && (
          <div className="space-y-2 rounded-md border bg-card p-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-medium">
                <Target className="h-3.5 w-3.5" />
                Rebate utilization · period to date
              </div>
              <span className="text-lg font-semibold tabular-nums">
                {util.maxPossibleRebate > 0 ? formatPercent(util.utilizationPct) : "—"}
              </span>
            </div>
            <Progress value={Math.min(100, util.utilizationPct)} />
            <div className="grid grid-cols-3 gap-2 text-xs text-muted-foreground">
              <div>
                <p>Rebate at current spend</p>
                <p className="font-medium text-foreground tabular-nums">
                  {formatCurrency(util.actualRebate)}
                </p>
              </div>
              <div>
                <p>Max at top tier</p>
                <p className="font-medium text-foreground tabular-nums">
                  {formatCurrency(util.maxPossibleRebate)}
                </p>
              </div>
              <div>
                <p>Missed</p>
                <p className="font-medium text-foreground tabular-nums">
                  {formatCurrency(util.missedRebate)}
                </p>
              </div>
            </div>
            {util.additionalSpendForMaxTier > 0 && (
              <p className="text-xs text-muted-foreground">
                Additional spend to reach top tier:{" "}
                <span className="font-medium text-foreground">
                  {formatCurrency(util.additionalSpendForMaxTier)}
                </span>
              </p>
            )}
            <p className="text-xs text-muted-foreground">
              {util.basis.evaluationPeriod === "lifetime"
                ? `Basis: lifetime matched spend, period to date (${formatDateRange(util.basis.periodStart, util.basis.periodEnd)}), against the lifetime tier thresholds.`
                : `Basis: matched spend period to date in the current ${util.basis.evaluationPeriod.replace(/_/g, " ")} evaluation period (${formatDateRange(util.basis.periodStart, util.basis.periodEnd)}) against the per-period tier thresholds.`}
            </p>
            {paidShareNote && (
              <p className="text-xs text-muted-foreground">{paidShareNote}</p>
            )}
            <p className="text-xs text-muted-foreground">
              Projection of what current spend earns at the tier — not
              earned-to-date. The header &ldquo;Rebates Earned&rdquo; counts
              only closed periods, so it&rsquo;s usually lower.
            </p>
            <p className="text-xs text-muted-foreground">
              Method:{" "}
              <span className="font-medium text-foreground">
                {util.rebateMethod === "marginal"
                  ? "Bracketed (per-tier)"
                  : "Retroactive (dollar-one)"}
              </span>{" "}
              · {util.tierCount} tier{util.tierCount === 1 ? "" : "s"}
              {util.rebateMethod === "cumulative" &&
                util.missedRebate === 0 &&
                util.maxPossibleRebate > 0 &&
                util.tierCount > 1 && (
                <>
                  {" "}
                  · Missed $0 is by design under retroactive math once the
                  top tier is crossed.
                </>
              )}
              {util.tierCount === 1 && (
                <>
                  {" "}
                  · Single-tier contract: actual always equals max.
                </>
              )}
            </p>
          </div>
        )}
        {hasCarveOut && carveOut && (
          <CarveOutRebateSection summary={carveOut} />
        )}
        {vendorId && (
          <div className="space-y-2">
            {shareRows.length === 0 || !anyShareRow ? (
              <div className="space-y-2 rounded-md border bg-card p-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2 text-sm font-medium">
                    <PieChart className="h-3.5 w-3.5" />
                    Market share
                  </div>
                  <span className="text-sm text-muted-foreground">—</span>
                </div>
                <p className="text-xs text-muted-foreground">
                  {!shareData
                    ? "Loading…"
                    : shareData.totalVendorSpend === 0
                      ? "No spend recorded for this vendor at this facility in the last 12 months."
                      : `No categorized COG for ${
                          productCategories && productCategories.length > 0
                            ? productCategories.join(", ")
                            : productCategory ?? "this vendor"
                        }. Total un-categorized vendor spend: ${formatCurrency(shareData.uncategorizedSpend)}.`}
                </p>
              </div>
            ) : (
              <>
                {keyedBy(
                  shareRows.filter(({ row }) => row !== null),
                  (s) => s.target,
                )
                  .map(({ key, item: { target, row } }) => {
                const label =
                  row?.category ??
                  productCategories?.find(
                    (c) => normalizeCategory(c) === target,
                  ) ??
                  productCategory ??
                  ""
                return (
                  <div
                    key={key}
                    className="space-y-2 rounded-md border bg-card p-3"
                  >
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2 text-sm font-medium">
                        <PieChart className="h-3.5 w-3.5" />
                        Market share
                        {label && (
                          <span className="text-xs font-normal text-muted-foreground">
                            · {label}
                          </span>
                        )}
                      </div>
                      {row ? (
                        <span className="text-lg font-semibold tabular-nums">
                          {formatPercent(row.sharePct)}
                        </span>
                      ) : (
                        <span className="text-sm text-muted-foreground">—</span>
                      )}
                    </div>
                    {row ? (
                      <>
                        <Progress value={Math.min(100, row.sharePct)} />
                        <p className="text-xs text-muted-foreground">
                          {formatCurrency(row.vendorSpend)} of{" "}
                          {formatCurrency(row.categoryTotal)} ·{" "}
                          {row.competingVendors === 1
                            ? "Sole supplier"
                            : `${row.competingVendors} vendors competing`}
                          {row.commitmentPct != null && (
                            <>
                              {" "}
                              · target {formatPercent(row.commitmentPct)}
                              {row.sharePct >= row.commitmentPct ? (
                                <span className="text-emerald-600"> (met)</span>
                              ) : (
                                <span className="text-amber-600">
                                  {" "}
                                  ({formatPercent(row.commitmentPct - row.sharePct)} short)
                                </span>
                              )}
                            </>
                          )}
                        </p>
                      </>
                    ) : (
                      <p className="text-xs text-muted-foreground">
                        No categorized COG for {label}.
                      </p>
                    )}
                  </div>
                )
              })}
                {(() => {
                  const dead = shareRows
                    .filter(({ row }) => row === null)
                    .map(
                      ({ target }) =>
                        productCategories?.find(
                          (c) => normalizeCategory(c) === target,
                        ) ?? target,
                    )
                  return dead.length > 0 ? (
                    <p className="text-xs text-muted-foreground">
                      No categorized COG for: {dead.join(", ")}.
                    </p>
                  ) : null
                })()}
              </>
            )}
          </div>
        )}
        {risk && (
          <div className="space-y-2 rounded-md border bg-card p-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-medium">
                <AlertTriangle className="h-3.5 w-3.5" />
                Renewal risk
              </div>
              <Badge variant={riskBadgeVariant} className="text-xs">
                {risk.riskLevel.charAt(0).toUpperCase() + risk.riskLevel.slice(1)}{" "}
                risk
              </Badge>
            </div>
            <div className="flex items-baseline gap-2">
              <span className="text-2xl font-semibold tabular-nums">
                {Math.round(risk.riskScore)}
              </span>
              <span className="text-xs text-muted-foreground">/ 100</span>
            </div>
            <p className="text-xs text-muted-foreground">
              Weighted composite — days-to-expiration 20% · compliance 25% ·
              price variance 20% · rebate utilization
              10% · open issues 10%.
            </p>
          </div>
        )}
      </CardContent>
    </Card>
  )
}

export function CarveOutRebateSection({
  summary,
}: {
  summary: CarveOutRebateSummary
}) {
  return (
    <div className="space-y-2 rounded-md border bg-card p-3">
      <div className="flex items-center gap-2 text-sm font-medium">
        <Scissors className="h-3.5 w-3.5" />
        Carve-out rebate
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <p className="text-xs text-muted-foreground">Earned (closed periods)</p>
          <p className="text-lg font-semibold tabular-nums">
            {formatCurrency(summary.earned)}
          </p>
        </div>
        <div>
          <p className="text-xs text-muted-foreground">Projected (open period)</p>
          <p className="text-lg font-semibold tabular-nums">
            {summary.projected != null ? formatCurrency(summary.projected) : "—"}
          </p>
          {summary.projectedPeriodStart && summary.projectedPeriodEnd && (
            <p className="text-xs text-muted-foreground">
              {formatDateRange(summary.projectedPeriodStart, summary.projectedPeriodEnd)}
            </p>
          )}
        </div>
      </div>
      <p className="text-xs text-muted-foreground">
        {summary.carvedOutSkuCount} carved-out SKU
        {summary.carvedOutSkuCount === 1 ? "" : "s"} · earned is the rebate
        ledger; projected is spend so far in the open period and is not earned
        until it closes.
      </p>
    </div>
  )
}
