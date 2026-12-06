"use client"

import { useQuery } from "@tanstack/react-query"
import { ChevronDown, HelpCircle } from "lucide-react"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Skeleton } from "@/components/ui/skeleton"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { getTieInShortfallLedger } from "@/lib/actions/contracts/tie-in-shortfall"
import { formatCurrency, formatCalendarDate } from "@/lib/formatting"
import {
  getContractCapitalSchedule,
  type ContractCapitalScheduleResult,
} from "@/lib/actions/contracts/tie-in"
import { Badge } from "@/components/ui/badge"
import {
  computeMinAnnualShortfall,
  rolling12MatchedSpendLabel,
} from "@/lib/contracts/min-annual-shortfall"
import { computeCapitalRetirementNeeded } from "@/lib/contracts/capital-retirement-needed"
import { queryKeys } from "@/lib/query-keys"
import Link from "next/link"
import { amortizationCardFigures } from "@/lib/contracts/capital-schedule-types"

interface ContractAmortizationCardProps {
  contractId: string
  fetcher?: (contractId: string) => Promise<ContractCapitalScheduleResult>
  scope?: "facility" | "vendor"
  showEndOfTermProjection?: boolean
}

export function ContractAmortizationCard({
  contractId,
  fetcher = getContractCapitalSchedule,
  scope = "facility",
  showEndOfTermProjection = true,
}: ContractAmortizationCardProps) {
  const { data, isLoading } = useQuery({
    queryKey: queryKeys.contracts.capitalSchedule(scope, contractId),
    queryFn: () => fetcher(contractId),
  })

  if (isLoading) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Capital Amortization</CardTitle>
        </CardHeader>
        <CardContent>
          <Skeleton className="h-48 w-full" />
        </CardContent>
      </Card>
    )
  }

  if (!data || !data.hasSchedule || data.schedule.length === 0) {
    if (data && data.capitalCost > 0) {
      const noScheduleFigures = amortizationCardFigures(data)
      const balanceDue = noScheduleFigures.balanceDue
      return (
        <Card>
          <CardHeader>
            <CardTitle>Capital Balance</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <SummaryTile
                label="Capital Cost"
                tooltip="The contract total — the cost of the capital, paid down by payments, credits, and any rebate applied to capital."
                value={formatCurrency(data.capitalCost)}
              />
              <SummaryTile
                label="Paid To Date"
                tooltip={
                  data.linkedCapitalContract
                    ? "Logged payments + credits. This tie-in's rebates count against the linked capital contract."
                    : "Logged payments + credits, plus any collected rebate applied to capital."
                }
                value={formatCurrency(noScheduleFigures.paidToDate)}
              />
              <SummaryTile
                label="Balance Due"
                tooltip="Capital cost minus everything applied (payments, credits, rebate)."
                value={formatCurrency(balanceDue)}
              />
              <SummaryTile
                label="Payments Applied"
                tooltip="Total of logged payments and credits against this capital balance."
                value={formatCurrency(data.paymentsAppliedToCapital)}
              />
            </div>
            <p className="text-xs text-muted-foreground">
              No financing schedule on this contract — add capital line items
              (cost, interest rate, term) to amortize it over time.
            </p>
            {data.linkedCapitalContract && (
              <p className="text-xs text-muted-foreground">
                Rebates apply to{" "}
                <Link
                  href={`${scope === "vendor" ? "/vendor" : "/dashboard"}/contracts/${data.linkedCapitalContract.id}`}
                  className="text-blue-600 hover:underline dark:text-blue-400"
                >
                  {data.linkedCapitalContract.name}
                </Link>
                .
              </p>
            )}
          </CardContent>
        </Card>
      )
    }
    return (
      <Card>
        <CardHeader>
          <CardTitle>Capital Amortization</CardTitle>
        </CardHeader>
        <CardContent>
          <p className="text-sm text-muted-foreground">
            No amortization schedule yet — set capital cost, interest rate,
            and term months on a term to generate.
          </p>
        </CardContent>
      </Card>
    )
  }

  const figures = amortizationCardFigures(data)
  const linked = data.linkedCapitalContract
  const showProjection = showEndOfTermProjection && !linked

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <span>Capital Amortization</span>
          <span className="text-xs font-normal text-muted-foreground">
            {formatCurrency(data.capitalCost)} @{" "}
            {(data.interestRate * 100).toFixed(2)}% over {data.termMonths} mo (
            {data.period})
          </span>
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-6">
        {data.capitalLineItems && data.capitalLineItems.length > 0 && (() => {
          const total = data.capitalLineItems.reduce(
            (acc, i) => acc + Math.max(0, i.contractTotal - i.initialSales),
            0,
          )
          return (
            <div className="space-y-2">
              <div className="flex items-baseline justify-between gap-2">
                <h4 className="text-sm font-medium">
                  Leased / Financed Items ({data.capitalLineItems.length})
                </h4>
                <span className="text-xs tabular-nums text-muted-foreground">
                  {formatCurrency(total)} financed total
                </span>
              </div>
              {(
                <div className="overflow-hidden rounded-md border">
                  <table className="w-full text-xs">
                    <thead className="bg-muted/40 text-[10px] uppercase tracking-wide text-muted-foreground">
                      <tr>
                        <th className="px-3 py-2 text-left font-medium">Description</th>
                        <th className="px-3 py-2 text-left font-medium">Item / Serial</th>
                        <th className="px-3 py-2 text-right font-medium">Contract</th>
                        <th className="px-3 py-2 text-right font-medium">Financed</th>
                        <th className="px-3 py-2 text-right font-medium">Rate</th>
                        <th className="px-3 py-2 text-right font-medium">Term</th>
                        <th className="px-3 py-2 text-left font-medium">Schedule</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.capitalLineItems.map((item) => {
                        const financed = Math.max(
                          0,
                          item.contractTotal - item.initialSales,
                        )
                        return (
                          <tr key={item.id} className="border-t">
                            <td className="px-3 py-2 font-medium">
                              {item.description}
                            </td>
                            <td className="px-3 py-2 text-muted-foreground">
                              {item.itemNumber || item.serialNumber ? (
                                <div className="space-y-0.5">
                                  {item.itemNumber && <div>{item.itemNumber}</div>}
                                  {item.serialNumber && (
                                    <div className="text-[10px]">
                                      SN: {item.serialNumber}
                                    </div>
                                  )}
                                </div>
                              ) : (
                                <span className="text-muted-foreground/60">—</span>
                              )}
                            </td>
                            <td className="px-3 py-2 text-right tabular-nums">
                              {formatCurrency(item.contractTotal)}
                              {item.initialSales > 0 && (
                                <div className="text-[10px] text-muted-foreground">
                                  −{formatCurrency(item.initialSales)} down
                                </div>
                              )}
                            </td>
                            <td className="px-3 py-2 text-right font-medium tabular-nums">
                              {formatCurrency(financed)}
                            </td>
                            <td className="px-3 py-2 text-right tabular-nums">
                              {(item.interestRate * 100).toFixed(2)}%
                            </td>
                            <td className="px-3 py-2 text-right tabular-nums">
                              {item.termMonths} mo
                            </td>
                            <td className="px-3 py-2 capitalize text-muted-foreground">
                              {item.paymentType} · {item.paymentCadence}
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )
        })()}

        <div className={`grid gap-4 ${showProjection ? "sm:grid-cols-3" : "sm:grid-cols-2"}`}>
          <SummaryTile
            label="Remaining Balance"
            tooltip={
              linked
                ? "Financed principal minus logged payments/credits. This contract's rebates pay down the linked capital contract, so they are not deducted here."
                : "Financed principal minus everything applied to the balance — collected rebate plus logged payments/credits."
            }
            value={formatCurrency(figures.remainingBalance)}
          />
          <SummaryTile
            label="Paid To Date"
            tooltip={
              linked
                ? "Logged payments/credits on this contract. Its rebates are applied to the linked capital contract."
                : "Total applied to the capital balance: collected rebate applied to capital plus logged payments/credits. On a pure capital contract this is your logged payments."
            }
            value={formatCurrency(figures.paidToDate)}
          />
          {showProjection ? (
            <SummaryTile
              label="Projected End-of-Term Balance"
              tooltip="Projected capital balance at the contract's scheduled end date given the trailing rebate-paydown velocity. $0 means the paydown is on track to retire the balance before the term ends."
              value={formatCurrency(figures.projectedEndOfTermBalance ?? figures.remainingBalance)}
            />
          ) : null}
        </div>

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-md border bg-card p-3" data-testid="amortization-rebates-applied">
            {linked ? (
              <>
                <p className="text-xs text-muted-foreground">Rebates apply to</p>
                <p className="mt-1 text-sm font-semibold">
                  <Link
                    href={`${scope === "vendor" ? "/vendor" : "/dashboard"}/contracts/${linked.id}`}
                    className="text-blue-600 hover:underline dark:text-blue-400"
                  >
                    {linked.name}
                  </Link>
                </p>
                <p className="mt-1 text-[11px] text-muted-foreground">
                  This tie-in is linked to that capital contract, so its
                  rebates are counted against that contract&apos;s balance.
                </p>
              </>
            ) : (
              <>
                <p className="text-xs text-muted-foreground">
                  Rebates Applied (lifetime)
                </p>
                <p className="mt-1 text-xl font-semibold tabular-nums text-blue-600 dark:text-blue-400">
                  {formatCurrency(figures.rebateAppliedToCapital ?? 0)}
                </p>
              </>
            )}
          </div>
          <div className="rounded-md border bg-card p-3">
            <p className="text-xs text-muted-foreground">
              Payments Applied (lifetime)
            </p>
            <p className="mt-1 text-xl font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">
              {formatCurrency(data.paymentsAppliedToCapital)}
            </p>
          </div>
          <div className="rounded-md border bg-card p-3">
            <p className="text-xs text-muted-foreground">Balance Due</p>
            <p className="mt-1 text-xl font-semibold tabular-nums">
              {formatCurrency(figures.balanceDue)}
            </p>
          </div>
          <div className="rounded-md border bg-card p-3">
            <p className="text-xs text-muted-foreground">Capital Cost</p>
            <p className="mt-1 text-xl font-semibold tabular-nums">
              {formatCurrency(data.capitalCost)}
            </p>
          </div>
        </div>

        {data.contractType === "tie_in" || data.contractType === "capital" ? (
          <TieInMinPurchaseBlock data={data} rebatesApplied={figures.rebateAppliedToCapital ?? 0} />
        ) : null}

        {scope === "facility" && (
          <ShortfallLedgerSection contractId={contractId} />
        )}

        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-xs text-muted-foreground">
              <tr className="border-b">
                <th className="py-2 pr-3 text-left font-medium">Period #</th>
                <th className="py-2 pr-3 text-left font-medium">Period Date</th>
                <th className="py-2 pr-3 text-right font-medium">
                  Opening Balance
                </th>
                <th className="py-2 pr-3 text-right font-medium">
                  Interest Charge
                </th>
                <th className="py-2 pr-3 text-right font-medium">
                  Principal Due
                </th>
                <th className="py-2 pr-3 text-right font-medium">
                  Amortization Due
                </th>
                {data.contractType === "tie_in" && !linked && (
                  <th className="py-2 pr-3 text-right font-medium">
                    Rebate Applied
                  </th>
                )}
                <th className="py-2 text-right font-medium">Closing Balance</th>
              </tr>
            </thead>
            <tbody>
              {data.schedule.map((row) => {
                const elapsed = row.periodNumber <= data.elapsedPeriods
                return (
                  <tr
                    key={row.periodNumber}
                    className={
                      "border-b last:border-0 " +
                      (elapsed ? "bg-muted/30" : "")
                    }
                  >
                    <td className="py-2 pr-3 font-medium">
                      {row.periodNumber}
                    </td>
                    <td className="py-2 pr-3 text-muted-foreground">
                      {formatCalendarDate(row.periodDate)}
                    </td>
                    <td className="py-2 pr-3 text-right tabular-nums">
                      {formatCurrency(row.openingBalance)}
                    </td>
                    <td className="py-2 pr-3 text-right tabular-nums">
                      {formatCurrency(row.interestCharge)}
                    </td>
                    <td className="py-2 pr-3 text-right tabular-nums">
                      {formatCurrency(row.principalDue)}
                    </td>
                    <td className="py-2 pr-3 text-right tabular-nums">
                      {formatCurrency(row.amortizationDue)}
                    </td>
                    {data.contractType === "tie_in" && !linked && (
                      <td
                        className={
                          "py-2 pr-3 text-right tabular-nums " +
                          (row.rebateAppliedThisPeriod > 0
                            ? "text-emerald-600"
                            : "text-muted-foreground")
                        }
                      >
                        {row.rebateAppliedThisPeriod > 0
                          ? formatCurrency(row.rebateAppliedThisPeriod)
                          : "—"}
                      </td>
                    )}
                    <td className="py-2 text-right tabular-nums">
                      {formatCurrency(row.closingBalance)}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </CardContent>
    </Card>
  )
}

function TieInMinPurchaseBlock({
  data,
  rebatesApplied,
}: {
  data: ContractCapitalScheduleResult
  rebatesApplied: number
}) {
  const shortfall = computeMinAnnualShortfall(
    data.rolling12Spend,
    data.minAnnualPurchase,
  )
  const retirement = computeCapitalRetirementNeeded({
    capitalAmount: data.capitalCost,
    rebatesApplied,
    monthsRemaining: data.monthsRemaining,
    rebatePercent: data.currentTierPercent,
  })

  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <div className="rounded-md border bg-card p-3">
        <div className="flex items-center gap-2">
          <p className="text-xs text-muted-foreground">
            Minimum Annual Purchase
          </p>
          {shortfall.floor != null ? (
            <Badge
              variant={shortfall.met ? "outline" : "destructive"}
              className="text-[10px]"
            >
              {shortfall.met
                ? "Met"
                : `short ${formatCurrency(shortfall.gap)}`}
            </Badge>
          ) : null}
        </div>
        <p className="mt-1 text-xl font-semibold tabular-nums">
          {shortfall.floor == null ? "—" : formatCurrency(shortfall.floor)}
        </p>
        <p
          className="mt-1 text-[11px] text-muted-foreground"
          data-testid="rolling12-matched-spend"
        >
          {rolling12MatchedSpendLabel(shortfall.spend)}
        </p>
        {data.minAnnualPurchase != null && data.minAnnualPurchaseSource === "baseline" && (
          <p className="mt-1 text-[11px] text-muted-foreground">
            Using the term baseline as the floor (no explicit minimum annual purchase set).
          </p>
        )}
        {data.minAnnualPurchase != null && data.minAnnualPurchaseCommitmentCount > 1 && (
          <p className="mt-1 text-[11px] text-muted-foreground">
            Lowest of {data.minAnnualPurchaseCommitmentCount} minimum commitments on this contract.
          </p>
        )}
        {data.minAnnualPurchase != null && data.minAnnualPace != null && (
          <p className="mt-1 text-[11px] text-muted-foreground">
            {data.minAnnualPace.onPaceToMeet
              ? "On pace to meet the minimum at current spend."
              : `Behind pace — about ${formatCurrency(data.minAnnualPace.monthlySpendNeeded)}/mo needed to reach the minimum.`}
          </p>
        )}
      </div>
      <div className="rounded-md border bg-card p-3">
        <div className="flex items-center gap-1 text-xs text-muted-foreground">
          <span>Annual Spend Needed to Retire Capital</span>
          <TooltipProvider delayDuration={200}>
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  aria-label="What is Annual Spend Needed to Retire Capital?"
                  className="inline-flex items-center text-muted-foreground hover:text-foreground"
                >
                  <HelpCircle className="h-3.5 w-3.5" />
                </button>
              </TooltipTrigger>
              <TooltipContent className="max-w-xs">
                <p className="text-xs">
                  At your current tier rebate (
                  {data.currentTierPercent.toFixed(2)}%), this much annual
                  spend over the remaining {data.monthsRemaining} month
                  {data.monthsRemaining === 1 ? "" : "s"} will close the
                  amortization balance.
                </p>
              </TooltipContent>
            </Tooltip>
          </TooltipProvider>
        </div>
        <p className="mt-1 text-xl font-semibold tabular-nums">
          {retirement.annualSpendNeeded == null
            ? "—"
            : formatCurrency(retirement.annualSpendNeeded)}
        </p>
        <p className="mt-1 text-[11px] text-muted-foreground">
          Remaining capital: {formatCurrency(retirement.remainingCapital)}
        </p>
      </div>
    </div>
  )
}

function ShortfallLedgerSection({ contractId }: { contractId: string }) {
  const { data } = useQuery({
    queryKey: queryKeys.contracts.tieInShortfallLedger(contractId),
    queryFn: () => getTieInShortfallLedger(contractId),
  })

  if (!data || data.length === 0) return null

  const outstanding = data.length > 0 ? data[data.length - 1]!.runningBalance : 0

  return (
    <Collapsible className="rounded-md border">
      <CollapsibleTrigger className="group flex w-full items-center justify-between gap-2 px-3 py-2 text-left">
        <span className="text-sm font-medium">Shortfall Carry-Forward</span>
        <span className="flex items-center gap-2">
          <span className="text-xs tabular-nums text-muted-foreground">
            Outstanding: {formatCurrency(outstanding)}
          </span>
          <ChevronDown className="h-4 w-4 text-muted-foreground transition-transform group-data-[state=open]:rotate-180" />
        </span>
      </CollapsibleTrigger>
      <CollapsibleContent>
        <div className="overflow-x-auto border-t">
          <table className="w-full text-sm">
            <thead className="text-xs text-muted-foreground">
              <tr className="border-b">
                <th className="py-2 pl-3 pr-3 text-left font-medium">Period</th>
                <th className="py-2 pr-3 text-right font-medium">
                  Scheduled Due
                </th>
                <th className="py-2 pr-3 text-right font-medium">
                  Rebate Earned
                </th>
                <th className="py-2 pr-3 text-right font-medium">Shortfall</th>
                <th className="py-2 pr-3 text-right font-medium">
                  Carried Balance
                </th>
              </tr>
            </thead>
            <tbody>
              {data.map((row) => (
                <tr key={row.id} className="border-b last:border-0">
                  <td className="py-2 pl-3 pr-3 font-medium">
                    {row.periodNumber}
                  </td>
                  <td className="py-2 pr-3 text-right tabular-nums">
                    {formatCurrency(row.scheduledDue)}
                  </td>
                  <td className="py-2 pr-3 text-right tabular-nums">
                    {formatCurrency(row.rebateEarned)}
                  </td>
                  <td
                    className={
                      "py-2 pr-3 text-right tabular-nums " +
                      (row.periodShortfall > 0
                        ? "text-amber-600 dark:text-amber-400"
                        : "text-muted-foreground")
                    }
                  >
                    {formatCurrency(row.periodShortfall)}
                  </td>
                  <td
                    className={
                      "py-2 pr-3 text-right tabular-nums " +
                      (row.runningBalance > 0 ? "font-medium" : "text-muted-foreground")
                    }
                  >
                    {formatCurrency(row.runningBalance)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </CollapsibleContent>
    </Collapsible>
  )
}

function SummaryTile({
  label,
  value,
  tooltip,
}: {
  label: string
  value: string
  tooltip: string
}) {
  return (
    <div className="rounded-md border bg-card p-3">
      <div className="flex items-center gap-1 text-xs text-muted-foreground">
        <span>{label}</span>
        <TooltipProvider delayDuration={200}>
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                aria-label={`What is ${label}?`}
                className="inline-flex items-center text-muted-foreground hover:text-foreground"
              >
                <HelpCircle className="h-3.5 w-3.5" />
              </button>
            </TooltipTrigger>
            <TooltipContent className="max-w-xs">
              <p className="text-xs">{tooltip}</p>
            </TooltipContent>
          </Tooltip>
        </TooltipProvider>
      </div>
      <div className="mt-1 text-xl font-semibold tabular-nums">{value}</div>
    </div>
  )
}
