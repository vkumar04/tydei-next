"use client"

import { complianceBand } from "@/lib/case-costing/compliance"
import { AlertTriangle, Stethoscope } from "lucide-react"
import { HeroStat } from "@/components/shared/stats/hero-stat"
import { Badge } from "@/components/ui/badge"
import { Skeleton } from "@/components/ui/skeleton"
import { formatCurrency, formatPercent } from "@/lib/formatting"
import {
  estimatedCoverageSuffix,
  formatPricedMarginPct,
  pricedCoverageLabel,
} from "@/lib/case-costing/priced-margin"
import {
  contractedMarginNote,
  estimatedCasesNote,
  reimbursementHeadline,
} from "@/lib/case-costing/reimbursement-display"

export interface CaseCostingHeroProps {
  totalCases: number
  avgCostPerCase: number
  avgMarginPct: number | null
  pricedCaseCount: number
  marginCaseCount: number
  contractedReimbursement: number
  estimatedReimbursement: number
  estimatedCaseCount: number
  contractedMarginPct: number | null
  onContractPct: number
  lowComplianceCases: number
  scopeLabel: string
  isLoading?: boolean
}

export function CaseCostingHero({
  totalCases,
  avgCostPerCase,
  avgMarginPct,
  pricedCaseCount,
  marginCaseCount,
  contractedReimbursement,
  estimatedReimbursement,
  estimatedCaseCount,
  contractedMarginPct,
  onContractPct,
  lowComplianceCases,
  scopeLabel,
  isLoading,
}: CaseCostingHeroProps) {
  const marginTone: "positive" | "negative" | "muted" =
    avgMarginPct === null
      ? "muted"
      : avgMarginPct > 0
        ? "positive"
        : avgMarginPct < 0
          ? "negative"
          : "muted"
  const split = { contractedReimbursement, estimatedReimbursement, estimatedCaseCount }
  const estimatedNote = estimatedCasesNote(estimatedCaseCount)
  const contractedOnly = contractedMarginNote({ contractedMarginPct, estimatedCaseCount })
  const complianceTone: "positive" | "negative" | "muted" =
    ({ good: "positive", fair: "muted", poor: "negative" } as const)[complianceBand(onContractPct)]

  return (
    <section className="rounded-xl border bg-card p-6 shadow-sm sm:p-8">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-xs uppercase tracking-wider text-muted-foreground">
            <Stethoscope className="h-3.5 w-3.5" />
            Case Costing
          </div>
          <h2 className="text-balance text-xl font-semibold leading-tight sm:text-2xl">
            {isLoading ? (
              <Skeleton className="h-7 w-72" />
            ) : (
              <>
                {totalCases.toLocaleString()}{" "}
                {totalCases === 1 ? "case" : "cases"} costed
                {" · "}
                <span className="text-muted-foreground">{scopeLabel}</span>
              </>
            )}
          </h2>
        </div>
        {lowComplianceCases > 0 && (
          <Badge
            variant="secondary"
            className="gap-1.5 bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-100"
          >
            <AlertTriangle className="h-3.5 w-3.5" />
            {lowComplianceCases} low-compliance {lowComplianceCases === 1 ? "case" : "cases"}
          </Badge>
        )}
      </div>

      <div className="mt-8 grid gap-6 border-y py-6 sm:grid-cols-2 lg:grid-cols-4">
        <HeroStat
          label="Total Cases"
          value={isLoading ? null : totalCases.toLocaleString()}
          sublabel="Across current scope"
          skeleton={<Skeleton className="h-9 w-28" />}
        />
        <HeroStat
          label="Avg Cost / Case"
          value={isLoading ? null : formatCurrency(avgCostPerCase)}
          sublabel="Supply + implant spend"
          skeleton={<Skeleton className="h-9 w-28" />}
        />
        <HeroStat
          label="Avg Margin"
          value={isLoading ? null : formatPricedMarginPct(avgMarginPct)}
          sublabel={`Reimbursement − spend · ${pricedCoverageLabel(pricedCaseCount, marginCaseCount)}${estimatedCoverageSuffix(estimatedCaseCount)}`}
          tone={marginTone}
          skeleton={<Skeleton className="h-9 w-28" />}
        />
        <HeroStat
          label="On-Contract Rate"
          value={isLoading ? null : formatPercent(onContractPct)}
          sublabel="Supply spend under contract"
          tone={complianceTone}
          skeleton={<Skeleton className="h-9 w-28" />}
        />
      </div>

      {!isLoading && estimatedCaseCount > 0 && (
        <p className="mt-4 text-sm text-muted-foreground" data-testid="hero-reimbursement-split">
          Reimbursement{" "}
          <span className="font-medium tabular-nums text-foreground">
            {reimbursementHeadline(split)}
          </span>
          {estimatedNote ? ` · ${estimatedNote}` : ""}
          {contractedOnly
            ? ` · ${contractedMarginPct === null ? "" : "margin "}${contractedOnly}`
            : ""}
        </p>
      )}
    </section>
  )
}
