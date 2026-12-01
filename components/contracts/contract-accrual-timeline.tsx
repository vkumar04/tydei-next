"use client"

import { useQuery } from "@tanstack/react-query"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Skeleton } from "@/components/ui/skeleton"
import { formatCurrency, formatNumber } from "@/lib/formatting"
import { formatRebateMethodLabel } from "@/lib/contracts/rebate-method-label"
import { getAccrualTimeline } from "@/lib/actions/contracts/accrual"
import { queryKeys } from "@/lib/query-keys"

interface ContractAccrualTimelineProps {
  contractId: string
  /** Charles 2026-04-26 #62: optional override so the vendor portal
   *  can pass `getVendorAccrualTimeline` (vendor-scoped) and reuse
   *  this whole UI. Defaults to the facility-scoped action. */
  fetcher?: (
    contractId: string,
  ) => ReturnType<typeof getAccrualTimeline>
  /** When the contract has a `carve_out` term it earns rebate per
   *  matched line item (carveOutPercent), not via spend tiers — so the
   *  "no tiers" empty state is misleading. Lets the parent flag it so
   *  the empty state reads correctly. */
  hasCarveOutTerm?: boolean
}

export function ContractAccrualTimeline({
  contractId,
  fetcher = getAccrualTimeline,
  hasCarveOutTerm = false,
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
          {hasCarveOutTerm
            ? "Carve-out contract — rebate accrues per matched line item (see the Pricing tab for carve-out rates), not by spend tier."
            : "No tiers defined yet — add terms and tiers to see accrual schedule."}
        </CardContent>
      </Card>
    )
  }

  // 2026-06-10: evaluation-period subtotal rows are interleaved with the
  // monthly rows (Charles "the monthly data was removed") — they restate
  // the months around them, so sums MUST skip them or double-count.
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
  // Charles 2026-04-23 — column header advertises the reset cadence so
  // users don't misread a quarterly-eval contract's cumulative as
  // lifetime. `cumulativeReset` is undefined on empty-rows early returns
  // and "lifetime" for multi-term contracts.
  const resetLabel: Record<string, string> = {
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

  // Bug 3 (2026-05-17): when ANY term on the contract is a
  // volume_rebate, surface a "Volume (units)" column alongside Spend so
  // users can see the qty that drove tier achievement. Tier ladder
  // thresholds for volume contracts are units, not dollars; the
  // accompanying Volume column makes the math legible.
  const isVolumeRebate =
    "isVolumeRebate" in data ? Boolean(data.isVolumeRebate) : false

  // bugs.rtfd 2026-06-13 M (Charles "show the market share at the time of
  // rebate in a column"): rows on market-share contracts carry the share
  // of the evaluation window each month belongs to. Render the column
  // only when at least one row has a value.
  const rowMarketShare = (row: (typeof data.rows)[number]): number | null => {
    const v = (row as unknown as { marketSharePercent?: number | null })
      .marketSharePercent
    return v == null ? null : Number(v)
  }
  const hasMarketShare = data.rows.some((r) => rowMarketShare(r) != null)

  // Bug 3 / leftover from bug #16: the Rate column previously rendered
  // "—" for any non-percent tier. Surface a clean label for each
  // rebate type so users can read what they're earning at a glance.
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
          {/* 2026-06-10: monthly rows are back (with period subtotal rows
              interleaved) — count the months, not the subtotals. */}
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
                // Only render per-term breakdown when the contract has
                // more than one rebate term AND at least one contribution
                // exists. Single-term contracts keep the compact display.
                // Subtotal rows stay compact — their months above carry
                // the breakdown.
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
                      {/* bugs.rtfd 2026-06-13 ("not taking the 500K growth
                          baseline into account"): when a growth baseline was
                          subtracted before the rate applied, show the basis so
                          rate × basis = accrued reconciles. */}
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
                            // Bug #16: fixed-rebate tiers ride through the
                            // engine with rebatePercent=0; show a flat
                            // dash rather than "0.00%" so the column
                            // reads cleanly across mixed term types.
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
