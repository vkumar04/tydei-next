"use client"

import { FileCheck2 } from "lucide-react"
import { HeroStat } from "@/components/shared/stats/hero-stat"
import { Badge } from "@/components/ui/badge"
import { Skeleton } from "@/components/ui/skeleton"
import { formatCurrency } from "@/lib/formatting"

export interface InvoiceValidationHeroStats {
  totalInvoices: number
  awaitingReview: number
  awaitingWithFindings: number
  flaggedVariance: number
  flaggedVariancePercent: number
  recovered: number
}

export interface InvoiceValidationHeroProps {
  stats: InvoiceValidationHeroStats
  loading?: boolean
}

export function InvoiceValidationHero({
  stats,
  loading = false,
}: InvoiceValidationHeroProps) {
  const {
    totalInvoices,
    awaitingReview,
    awaitingWithFindings,
    flaggedVariance,
    flaggedVariancePercent,
    recovered,
  } = stats

  const statusLabel =
    awaitingReview > 0
      ? `${awaitingReview} awaiting review`
      : totalInvoices > 0
        ? "All caught up"
        : "No invoices"
  const statusTone =
    awaitingReview > 0
      ? "bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-100"
      : totalInvoices > 0
        ? "bg-emerald-100 text-emerald-900 dark:bg-emerald-900/40 dark:text-emerald-100"
        : "bg-muted text-muted-foreground"

  const headline =
    flaggedVariance > 0
      ? `${formatCurrency(flaggedVariance)} billed over contract price or PO quantity on invoices awaiting review.`
      : totalInvoices > 0
        ? `Tracking ${totalInvoices} invoice${totalInvoices === 1 ? "" : "s"} against contract pricing.`
        : "No invoices imported yet."

  return (
    <section className="rounded-xl border bg-card p-6 shadow-sm sm:p-8">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-xs uppercase tracking-wider text-muted-foreground">
            <FileCheck2 className="h-3.5 w-3.5" />
            Invoice Validation
          </div>
          <h2 className="text-balance text-xl font-semibold leading-tight sm:text-2xl">
            {headline}
          </h2>
        </div>
        <Badge
          variant="secondary"
          className={`text-sm font-medium ${statusTone}`}
        >
          {statusLabel}
        </Badge>
      </div>

      <div className="mt-8 grid gap-6 border-y py-6 sm:grid-cols-2 lg:grid-cols-4">
        <HeroStat
          label="Total Invoices"
          value={loading ? null : totalInvoices.toString()}
          sublabel="under validation"
          skeleton={<Skeleton className="h-9 w-28 sm:h-10" />}
        />
        <HeroStat
          label="Awaiting Review"
          value={loading ? null : awaitingReview.toString()}
          sublabel={
            awaitingReview === 0
              ? "nothing pending"
              : awaitingWithFindings > 0
                ? `${awaitingWithFindings} with validation findings`
                : "none with findings"
          }
          tone={awaitingWithFindings > 0 ? "negative" : "muted"}
          skeleton={<Skeleton className="h-9 w-28 sm:h-10" />}
        />
        <HeroStat
          label="Flagged Variance"
          value={loading ? null : formatCurrency(flaggedVariance)}
          sublabel={
            flaggedVariance <= 0
              ? "nothing over contract on open invoices"
              : flaggedVariancePercent > 0
                ? `overcharged lines avg ${flaggedVariancePercent.toFixed(1)}% over contract`
                : "over PO quantity on open invoices"
          }
          tone={flaggedVariance > 0 ? "negative" : "muted"}
          skeleton={<Skeleton className="h-9 w-28 sm:h-10" />}
        />
        <HeroStat
          label="Recovered"
          value={loading ? null : formatCurrency(recovered)}
          sublabel="overbilling on resolved disputes"
          tone={recovered > 0 ? "positive" : "muted"}
          skeleton={<Skeleton className="h-9 w-28 sm:h-10" />}
        />
      </div>
    </section>
  )
}
