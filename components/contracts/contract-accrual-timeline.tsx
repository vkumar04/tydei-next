"use client"

import { useQuery } from "@tanstack/react-query"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Skeleton } from "@/components/ui/skeleton"
import { formatCurrency, formatNumber } from "@/lib/formatting"
import { formatRebateMethodLabel } from "@/lib/contracts/rebate-method-label"
import { getAccrualTimeline } from "@/lib/actions/contracts/accrual"
import { queryKeys } from "@/lib/query-keys"

export function accrualTimelineEmptyMessage(input: {
  hasCarveOutTerm: boolean
  hasTiers: boolean
  scope: "facility" | "vendor"
}): string {
  if (input.hasCarveOutTerm) {
    return "Carve-out contract — rebate accrues per matched line item (see the Pricing tab for carve-out rates), not by spend tier."
  }
  if (!input.hasTiers) {
    return "No tiers defined yet — add terms and tiers to see accrual schedule."
  }
  return input.scope === "vendor"
    ? "No accruals yet — this contract has tiers, but no contract-tagged purchases have been matched to it."
    : "No accruals yet — this contract has tiers, but no qualifying purchases fall in its terms yet."
}

interface ContractAccrualTimelineProps {
  contractId: string
  fetcher?: (
    contractId: string,
  ) => ReturnType<typeof getAccrualTimeline>
  hasCarveOutTerm?: boolean
  hasTiers?: boolean
  scope?: "facility" | "vendor"
}

export function ContractAccrualTimeline({
  contractId,
  fetcher = getAccrualTimeline,
  hasCarveOutTerm = false,
  hasTiers = false,
  scope = "facility",
}: ContractAccrualTimelineProps) {
  const { data, isLoading } = useQuery({
    queryKey: queryKeys.contracts.accrualTimeline(contractId),
    queryFn: () => fetcher(contractId),
  })

  if (isLoading || !data) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Accrual Timeline</CardTitle>
        </CardHeader>
        <CardContent>
          <Skeleton className="h-40 w-full" />
        </CardContent>
      </Card>
    )
  }

  if (data.rows.length === 0) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Accrual Timeline</CardTitle>
        </CardHeader>
        <CardContent className="py-8 text-center text-sm text-muted-foreground">
          {accrualTimelineEmptyMessage({ hasCarveOutTerm, hasTiers, scope })}
        </CardContent>
      </Card>
    )
  }

  const isSubtotal = (r: (typeof data.rows)[number]): boolean =>
    Boolean((r as unknown as { isPeriodSubtotal?: boolean }).isPeriodSubtotal)
  const monthRows = data.rows.filter((r) => !isSubtotal(r))
  const earnedTotal = Number(data.totals.earned)
  const projectedTotal = Number(data.totals.projected)
  const rowProjected = (row: (typeof data.rows)[number]): number =>
    Number((row as unknown as { projectedAmount?: number }).projectedAmount ?? 0)
  const latest = data.rows[data.rows.length - 1]
  const termLabels = data.termLabels ?? []
  const isMultiTerm = termLabels.length > 1
  const cumulativeAnchored =
    "cumulativeAnchored" in data && data.cumulativeAnchored === true
  const resetLabel: Record<string, string> = cumulativeAnchored
    ? {
        monthly: "month-to-date",
        quarterly: "evaluation quarter to date",
        semi_annual: "evaluation half to date",
        annual: "evaluation year to date",
        lifetime: "lifetime",
      }
    : {
        monthly: "month-to-date",
        quarterly: "quarter-to-date",
        semi_annual: "half-to-date",
        annual: "year-to-date",
        lifetime: "lifetime",
      }
  const cumulativeHeader =
    "cumulativeReset" in data && data.cumulativeReset
      ? `Cumulative (${resetLabel[data.cumulativeReset] ?? "lifetime"})`
      : "Cumulative"

  const isVolumeRebate =
    "isVolumeRebate" in data ? Boolean(data.isVolumeRebate) : false

  const rowMarketShare = (row: (typeof data.rows)[number]): number | null => {
    const v = (row as unknown as { marketSharePercent?: number | null })
      .marketSharePercent
    return v == null ? null : Number(v)
  }
  const hasMarketShare = data.rows.some((r) => rowMarketShare(r) != null)

  const formatRate = (
    rebateType: string | null | undefined,
    rebatePercent: number,
    rebateValue: number,
  ): string => {
    switch (rebateType) {
      case "percent_of_spend":
        return rebatePercent > 0 ? `${rebatePercent.toFixed(2)}%` : "—"
      case "fixed_rebate":
        return rebateValue > 0 ? `${formatCurrency(rebateValue, true)} / period` : "—"
      case "fixed_rebate_per_unit":
        return rebateValue > 0 ? `${formatCurrency(rebateValue, true)} / unit` : "—"
      case "per_procedure_rebate":
        return rebateValue > 0 ? `${formatCurrency(rebateValue, true)} / procedure` : "—"
      default:
        return rebatePercent > 0 ? `${rebatePercent.toFixed(2)}%` : "—"
    }
  }

  return (
    <Card>
      <CardHeader className="flex-row items-start justify-between space-y-0">
        <div>
          <CardTitle>Accrual Timeline</CardTitle>
          <p className="text-xs text-muted-foreground pt-1">
            Method: {formatRebateMethodLabel(data.method, { short: true })}{" "}
            · Earned: {formatCurrency(earnedTotal)}
            {projectedTotal !== 0 && (
              <> · Projected (open period): {formatCurrency(projectedTotal)}</>
            )}
          </p>
          {isMultiTerm && (
            <p className="text-[11px] text-muted-foreground pt-0.5">
              Contract has {termLabels.length} rebate terms — rows expand to
              show each term&rsquo;s contribution.
            </p>
          )}
        </div>
        <Badge variant="secondary" className="shrink-0">
          {`${monthRows.length} month${monthRows.length === 1 ? "" : "s"}`}
        </Badge>
      </CardHeader>
      <CardContent>
        <div className="max-h-80 overflow-y-auto">
          <table className="w-full text-sm">
            <thead className="sticky top-0 bg-background text-xs text-muted-foreground">
              <tr className="border-b">
                <th className="py-2 text-left font-medium">Month</th>
                <th className="py-2 text-right font-medium">Spend</th>
                <th className="py-2 text-right font-medium">{cumulativeHeader}</th>
                {isVolumeRebate && (
                  <th className="py-2 text-right font-medium">Volume (units)</th>
                )}
                {hasMarketShare && (
                  <th className="py-2 text-right font-medium">Market Share</th>
                )}
                <th className="py-2 text-center font-medium">Tier</th>
                <th className="py-2 text-right font-medium">Rate</th>
                <th className="py-2 text-right font-medium">Accrued</th>
              </tr>
            </thead>
            <tbody>
              {data.rows.map((row) => {
                const contributions = row.termContributions ?? []
                const subtotal = isSubtotal(row)
                const showBreakdown =
                  isMultiTerm && contributions.length > 0 && !subtotal
                return (
                  <tr
                    key={subtotal ? `subtotal-${row.month}` : row.month}
                    className={
                      subtotal
                        ? "border-b last:border-0 bg-muted/40 font-semibold align-top"
                        : "border-b last:border-0 hover:bg-muted/30 align-top"
                    }
                  >
                    <td className="py-2">
                      {subtotal ? `${row.month} · total` : row.month}
                    </td>
                    <td className="py-2 text-right tabular-nums">
                      {formatCurrency(Number(row.spend))}
                    </td>
                    <td className="py-2 text-right tabular-nums">
                      {formatCurrency(Number(row.cumulativeSpend))}
                      {(() => {
                        const baseline = Number(
                          (row as unknown as { growthBaselineApplied?: number })
                            .growthBaselineApplied ?? 0,
                        )
                        if (!subtotal || baseline <= 0) return null
                        const basis = Math.max(
                          0,
                          Number(row.cumulativeSpend) - baseline,
                        )
                        return (
                          <div className="text-[10px] font-normal text-muted-foreground">
                            − {formatCurrency(baseline)} growth baseline
                            <br />= {formatCurrency(basis)} basis
                          </div>
                        )
                      })()}
                    </td>
                    {isVolumeRebate && (
                      <td className="py-2 text-right tabular-nums">
                        {formatNumber(
                          Number(
                            (row as unknown as { volume?: number }).volume ?? 0,
                          ),
                        )}
                      </td>
                    )}
                    {hasMarketShare && (
                      <td className="py-2 text-right tabular-nums">
                        {rowMarketShare(row) != null
                          ? `${(rowMarketShare(row) as number).toFixed(1)}%`
                          : "—"}
                      </td>
                    )}
                    <td className="py-2 text-center">
                      {showBreakdown ? (
                        <div className="flex flex-col items-center gap-0.5">
                          {contributions.map((c) => (
                            <Badge
                              key={c.termIndex}
                              variant="outline"
                              className="text-[10px]"
                            >
                              {c.tierAchieved > 0 ? `T${c.termIndex + 1}·${c.tierAchieved}` : "—"}
                            </Badge>
                          ))}
                        </div>
                      ) : row.tierAchieved > 0 ? (
                        <Badge variant="outline" className="text-xs">
                          {row.tierAchieved}
                        </Badge>
                      ) : (
                        <span className="text-xs text-muted-foreground">—</span>
                      )}
                    </td>
                    <td className="py-2 text-right tabular-nums">
                      {showBreakdown ? (
                        <div className="flex flex-col gap-0.5 text-xs">
                          {contributions.map((c) => {
                            const pct = Number(c.rebatePercent)
                            return (
                              <span key={c.termIndex} className="tabular-nums">
                                <span className="text-muted-foreground mr-1">
                                  {termLabels[c.termIndex]?.termName ?? `T${c.termIndex + 1}`}:
                                </span>
                                {pct > 0 ? `${pct.toFixed(2)}%` : "—"}
                              </span>
                            )
                          })}
                        </div>
                      ) : (
                        <>
                          {formatRate(
                            (row as unknown as { achievedRebateType?: string | null })
                              .achievedRebateType ?? null,
                            Number(row.rebatePercent),
                            Number(
                              (row as unknown as { achievedRebateValue?: number })
                                .achievedRebateValue ?? 0,
                            ),
                          )}
                        </>
                      )}
                    </td>
                    <td className="py-2 text-right font-medium tabular-nums">
                      {showBreakdown ? (
                        <div className="flex flex-col items-end gap-0.5 text-xs">
                          {contributions.map((c) => (
                            <span key={c.termIndex} className="tabular-nums">
                              {formatCurrency(Number(c.accruedAmount))}
                            </span>
                          ))}
                          <span className="border-t mt-0.5 pt-0.5 font-semibold">
                            {formatCurrency(Number(row.accruedAmount))}
                          </span>
                        </div>
                      ) : (
                        <>{formatCurrency(Number(row.accruedAmount))}</>
                      )}
                      {rowProjected(row) !== 0 && (
                        <div className="text-[10px] font-normal text-muted-foreground">
                          incl. {formatCurrency(rowProjected(row))} projected
                        </div>
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
            <tfoot>
              <tr className="border-t font-medium">
                <td
                  colSpan={5 + (isVolumeRebate ? 1 : 0) + (hasMarketShare ? 1 : 0)}
                  className="py-2 text-right text-xs text-muted-foreground"
                >
                  Latest cumulative spend: {formatCurrency(Number(latest.cumulativeSpend))}
                </td>
                <td className="py-2 text-right tabular-nums">
                  {formatCurrency(earnedTotal)}
                  <div className="text-[10px] font-normal text-muted-foreground">
                    earned
                  </div>
                  {projectedTotal !== 0 && (
                    <div className="text-[10px] font-normal text-muted-foreground">
                      + {formatCurrency(projectedTotal)} projected
                    </div>
                  )}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      </CardContent>
    </Card>
  )
}
