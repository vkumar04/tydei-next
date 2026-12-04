"use client"

import {
  compactReimbursement,
  estimatedCasesNote,
  reimbursementHeadline,
} from "@/lib/case-costing/reimbursement-display"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { surgeonScoreInputsNote } from "@/lib/case-costing/score-calc"
import { DataTable } from "@/components/shared/tables/data-table"
import { EmptyState } from "@/components/shared/empty-state"
import { User } from "lucide-react"
import { formatCurrency, formatPercent } from "@/lib/formatting"
import { surgeonScorecardColumnsFor } from "./surgeon-scorecard-columns"
import type { Surgeon } from "@/lib/case-costing/surgeon-derivation"
import { UNKNOWN_PAYOR_LABEL, type PayorMixSummary } from "@/lib/case-costing/payor-mix"

interface SurgeonsTabProps {
  scorecards: Surgeon[]
  isLoading: boolean
  payorMix: PayorMixSummary | null
}

export function SurgeonsTab({
  scorecards,
  isLoading,
  payorMix,
}: SurgeonsTabProps) {
  return (
    <div className="space-y-4">
      {payorMix && <FacilityPayorMixCard summary={payorMix} />}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Surgeon scorecards</CardTitle>
          <p className="text-xs text-muted-foreground" data-testid="surgeon-score-inputs">
            {surgeonScoreInputsNote(true)}
          </p>
        </CardHeader>
        <CardContent>
          {!isLoading && scorecards.length === 0 ? (
            <EmptyState
              icon={User}
              title="No surgeons yet"
              description="Upload case data to derive surgeon scorecards."
            />
          ) : (
            <DataTable
              columns={surgeonScorecardColumnsFor(scorecards)}
              data={scorecards}
              isLoading={isLoading}
              enableColumnFilters
              searchKey="name"
              searchPlaceholder="Search surgeon…"
              getRowId={(row) => row.name}
              pagination
            />
          )}
        </CardContent>
      </Card>
    </div>
  )
}

function FacilityPayorMixCard({ summary }: { summary: PayorMixSummary }) {
  const rows: Array<{ key: string; label: string }> = [
    { key: "commercial", label: "Commercial" },
    { key: "medicare", label: "Medicare" },
    { key: "medicaid", label: "Medicaid" },
    { key: "private", label: "Private" },
    { key: "workers_comp", label: "Workers' comp" },
    { key: "other", label: "Other" },
  ]

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Facility payor mix</CardTitle>
      </CardHeader>
      <CardContent>
        <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
          {rows.map((r) => {
            const share =
              summary.shares[r.key as keyof typeof summary.shares] ?? 0
            const reimb =
              summary.reimbursementByPayor[
                r.key as keyof typeof summary.reimbursementByPayor
              ] ?? 0
            const estimated =
              summary.estimatedReimbursementByPayor[
                r.key as keyof typeof summary.estimatedReimbursementByPayor
              ] ?? 0
            const estimatedCases =
              summary.estimatedCasesByPayor[
                r.key as keyof typeof summary.estimatedCasesByPayor
              ] ?? 0
            return (
              <div key={r.key} className="rounded-lg border p-3">
                <p className="text-xs text-muted-foreground">{r.label}</p>
                <p className="text-lg font-bold tabular-nums">
                  {formatPercent(share * 100, 0)}
                </p>
                <p className="text-xs text-muted-foreground">
                  {formatCurrency(reimb)}
                </p>
                {estimatedCases > 0 && (
                  <p className="text-xs text-amber-700 dark:text-amber-300">
                    {compactReimbursement(estimated)} estimated · {estimatedCases} case
                    {estimatedCases === 1 ? "" : "s"}
                  </p>
                )}
              </div>
            )
          })}
        </div>
        {summary.estimatedCaseCount > 0 && (
          <p className="mt-3 text-xs text-muted-foreground" data-testid="payor-mix-reimbursement-split">
            Reimbursement {reimbursementHeadline(summary)}
            {estimatedCasesNote(summary.estimatedCaseCount)
              ? ` · ${estimatedCasesNote(summary.estimatedCaseCount)}`
              : ""}
          </p>
        )}
        {summary.casesWithoutPayor > 0 && (
          <p className="mt-3 text-xs text-muted-foreground">
            {UNKNOWN_PAYOR_LABEL} payor: {summary.casesWithoutPayor} case
            {summary.casesWithoutPayor === 1 ? "" : "s"}
            {summary.casesWithoutPayor === summary.totalCases
              ? ". Upload case data with a payor column to see the mix."
              : " (excluded from share denominator)."}
          </p>
        )}
      </CardContent>
    </Card>
  )
}
