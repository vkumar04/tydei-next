"use client"

import { Database } from "lucide-react"
import { HeroStat } from "@/components/shared/stats/hero-stat"
import { Skeleton } from "@/components/ui/skeleton"
import { formatCalendarDate, formatCurrency } from "@/lib/formatting"

export interface CogHeroProps {
  totalSpend: number
  totalItems: number
  onContractCount: number
  offContractCount: number
  priceDiscrepancyCount?: number
  minPODate: Date | string | null
  maxPODate: Date | string | null
  isLoading?: boolean
}

const utcMonthYear = new Intl.DateTimeFormat("en-US", {
  month: "short",
  year: "numeric",
  timeZone: "UTC",
})

function formatUtcMonthYear(date: Date | string): string {
  return utcMonthYear.format(new Date(date))
}

export function CogHero({
  totalSpend,
  totalItems,
  onContractCount,
  offContractCount,
  priceDiscrepancyCount = 0,
  minPODate,
  maxPODate,
  isLoading,
}: CogHeroProps) {
  const discrepancyNote =
    priceDiscrepancyCount > 0
      ? ` · ${priceDiscrepancyCount.toLocaleString()} price ${
          priceDiscrepancyCount === 1 ? "discrepancy" : "discrepancies"
        }`
      : ""
  const onContractPct =
    totalItems > 0 ? Math.round((onContractCount / totalItems) * 100) : 0
  const dateRangeLabel =
    minPODate && maxPODate
      ? `${formatCalendarDate(minPODate)} – ${formatCalendarDate(maxPODate)}`
      : "No data loaded"
  const dateRangeShort =
    minPODate && maxPODate
      ? `${formatUtcMonthYear(minPODate)} – ${formatUtcMonthYear(maxPODate)}`
      : "—"
  const headline =
    totalItems > 0
      ? `${formatCurrency(totalSpend)} across ${totalItems.toLocaleString()} ${
          totalItems === 1 ? "record" : "records"
        }`
      : "No purchase history loaded yet"

  return (
    <section className="rounded-xl border bg-card p-6 shadow-sm sm:p-8">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-[11px] uppercase tracking-wider text-muted-foreground">
            <Database className="h-3.5 w-3.5" />
            COG Data
          </div>
          <h2 className="text-balance text-xl font-semibold leading-tight sm:text-2xl">
            {isLoading ? (
              <Skeleton className="h-7 w-72" />
            ) : (
              <>
                {headline}
                {minPODate && maxPODate ? (
                  <>
                    {" · "}
                    <span className="text-muted-foreground">
                      {dateRangeLabel}
                    </span>
                  </>
                ) : null}
              </>
            )}
          </h2>
        </div>
      </div>

      <div className="mt-8 grid gap-6 border-y py-6 sm:grid-cols-2 lg:grid-cols-4">
        <HeroStat
          label="Total Spend"
          value={isLoading ? null : formatCurrency(totalSpend)}
          sublabel="Lifetime cost of goods"
          skeleton={<Skeleton className="h-9 w-28" />}
        />
        <HeroStat
          label="On-Contract"
          value={isLoading ? null : `${onContractPct}%`}
          sublabel={
            totalItems > 0
              ? `${onContractCount.toLocaleString()} of ${totalItems.toLocaleString()} records${discrepancyNote}`
              : "No records yet"
          }
          tone={onContractPct > 0 ? "positive" : "muted"}
          skeleton={<Skeleton className="h-9 w-28" />}
        />
        <HeroStat
          label="Total Records"
          value={isLoading ? null : totalItems.toLocaleString()}
          sublabel={
            offContractCount > 0
              ? `${offContractCount.toLocaleString()} off-contract`
              : "All matched or pending"
          }
          skeleton={<Skeleton className="h-9 w-28" />}
        />
        <HeroStat
          label="Data Range"
          value={isLoading ? null : dateRangeShort}
          sublabel={
            minPODate && maxPODate ? dateRangeLabel : "Import data to begin"
          }
          skeleton={<Skeleton className="h-9 w-28" />}
        />
      </div>
    </section>
  )
}
