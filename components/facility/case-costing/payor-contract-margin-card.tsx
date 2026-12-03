"use client"

import { useState } from "react"
import { useQuery } from "@tanstack/react-query"
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  CardDescription,
} from "@/components/ui/card"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Skeleton } from "@/components/ui/skeleton"
import { formatCurrency } from "@/lib/formatting"
import {
  estimatedCoverageSuffix,
  formatPricedMarginPct,
  pricedCoverageLabel,
} from "@/lib/case-costing/priced-margin"
import {
  basisCountsLabel,
  reimbursementSplitNote,
} from "@/lib/case-costing/reimbursement-display"
import { queryKeys } from "@/lib/query-keys"
import { getPayorContractMarginSummary } from "@/lib/actions/case-costing/payor-margin"
import { caseCostingQueries } from "./case-costing-queries"

export function PayorContractMarginCard() {
  const [selected, setSelected] = useState<string | undefined>(undefined)

  const contractsQuery = useQuery(caseCostingQueries.payorMarginOptions())

  const summaryQuery = useQuery({
    queryKey: queryKeys.cases.payorMarginSummary(selected),
    queryFn: () =>
      selected ? getPayorContractMarginSummary(selected) : null,
    enabled: !!selected,
  })

  const options = contractsQuery.data ?? []
  const summary = summaryQuery.data

  return (
    <Card>
      <CardHeader>
        <CardTitle>Payor Contract Margin</CardTitle>
        <CardDescription>
          Pick a payor contract to estimate reimbursement, priced-case
          coverage and margin across this facility&apos;s cases for that
          contract&apos;s payor with a surgery date inside its term.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <Select value={selected ?? ""} onValueChange={(v) => setSelected(v)}>
          <SelectTrigger className="max-w-md">
            <SelectValue placeholder="Select payor contract" />
          </SelectTrigger>
          <SelectContent>
            {options.map((o) => (
              <SelectItem key={o.id} value={o.id}>
                {o.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        {summaryQuery.isLoading ? (
          <div className="grid gap-3 sm:grid-cols-3">
            <Skeleton className="h-20 w-full" />
            <Skeleton className="h-20 w-full" />
            <Skeleton className="h-20 w-full" />
          </div>
        ) : summary ? (
          <>
            <div className="grid gap-3 sm:grid-cols-2">
              <Stat
                label="Est. Reimbursement"
                value={formatCurrency(summary.estReimbursement)}
                sub={
                  reimbursementSplitNote({
                    contractedReimbursement: summary.contractedReimbursement,
                    estimatedReimbursement: summary.estimatedReimbursement,
                    estimatedCaseCount: summary.estimatedCases,
                  }) ?? undefined
                }
              />
              <Stat
                label="Priced Cases"
                value={String(summary.pricedCases)}
                sub={[
                  `${pricedCoverageLabel(summary.pricedCases, summary.totalCases)}${estimatedCoverageSuffix(summary.estimatedCases)} · stored reimbursement or a contract CPT rate`,
                  basisCountsLabel(summary.basisCounts),
                ]
                  .filter(Boolean)
                  .join(" · ")}
              />
            </div>
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-medium text-muted-foreground">
                  Margin on Priced Cases
                </CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-2xl font-bold tabular-nums">
                  {formatCurrency(summary.totalMargin)}
                </p>
                <p className="text-xs text-muted-foreground">
                  {formatPricedMarginPct(summary.marginPct)} margin ·{" "}
                  {formatCurrency(summary.pricedSpend)} spend ·{" "}
                  {pricedCoverageLabel(summary.pricedCases, summary.totalCases)}
                </p>
                {summary.estimatedCases > 0 && (
                  <p className="text-xs text-amber-700 dark:text-amber-300" data-testid="payor-margin-estimated">
                    {summary.estimatedCases} pooled case
                    {summary.estimatedCases === 1 ? " has" : "s have"} no single matching contract and
                    {summary.estimatedCases === 1 ? " is" : " are"} priced from this contract as an estimate (
                    {formatCurrency(summary.estimatedReimbursement)}). Margin
                    without the estimated cases:{" "}
                    {formatPricedMarginPct(summary.contractedMarginPct)}
                  </p>
                )}
                {summary.unpricedCases > 0 && (
                  <p className="text-xs text-muted-foreground">
                    {summary.unpricedCases} unpriced case
                    {summary.unpricedCases === 1 ? "" : "s"} for this payor (
                    {formatCurrency(summary.unpricedSpend)} spend) excluded
                    from margin
                  </p>
                )}
                {summary.linkedOutOfTermCases > 0 && (
                  <p className="text-xs text-amber-600 dark:text-amber-400">
                    {summary.linkedOutOfTermCases} case
                    {summary.linkedOutOfTermCases === 1 ? "" : "s"} linked to
                    this contract {summary.linkedOutOfTermCases === 1 ? "has a" : "have"}{" "}
                    surgery date{summary.linkedOutOfTermCases === 1 ? "" : "s"}{" "}
                    outside its term and {summary.linkedOutOfTermCases === 1 ? "is" : "are"}{" "}
                    not counted here
                  </p>
                )}
              </CardContent>
            </Card>
          </>
        ) : (
          <p className="text-sm text-muted-foreground">
            Choose a payor contract to see margin.
          </p>
        )}
      </CardContent>
    </Card>
  )
}

function Stat({
  label,
  value,
  sub,
}: {
  label: string
  value: string
  sub?: string
}) {
  return (
    <div className="rounded-md border bg-card p-3">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="text-lg font-semibold tabular-nums">{value}</p>
      {sub ? <p className="text-[11px] text-muted-foreground">{sub}</p> : null}
    </div>
  )
}
