"use client"

import { AlertTriangle, FileText } from "lucide-react"
import { HeroStat } from "@/components/shared/stats/hero-stat"
import { Badge } from "@/components/ui/badge"
import { Skeleton } from "@/components/ui/skeleton"
import { formatCurrency } from "@/lib/formatting"
import {
  submittedForReviewLabel,
  type VendorSubmittedForReview,
} from "@/lib/vendor/submitted-for-review-label"

export interface VendorContractsHeroProps {
  totalContracts: number
  activeCount: number
  facilitiesServed: number
  totalValue: number
  submittedForReview: VendorSubmittedForReview
  expiringSoon: number
  expiringSoonWindowDays?: number
  isLoading?: boolean
}

export function VendorContractsHero({
  totalContracts,
  activeCount,
  facilitiesServed,
  totalValue,
  submittedForReview,
  expiringSoon,
  expiringSoonWindowDays,
  isLoading,
}: VendorContractsHeroProps) {
  return (
    <section className="rounded-xl border bg-card p-6 shadow-sm sm:p-8">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-xs uppercase tracking-wider text-muted-foreground">
            <FileText className="h-3.5 w-3.5" />
            Vendor contract portfolio
          </div>
          <h2 className="text-balance text-xl font-semibold leading-tight sm:text-2xl">
            {isLoading ? (
              <Skeleton className="h-7 w-72" />
            ) : (
              <>
                {totalContracts}{" "}
                {totalContracts === 1 ? "contract" : "contracts"}
                {" · "}
                <span className="text-muted-foreground">
                  {facilitiesServed}{" "}
                  {facilitiesServed === 1 ? "facility" : "facilities"} served
                </span>
              </>
            )}
          </h2>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {!isLoading && submittedForReview.count > 0 && (
            <Badge
              variant="secondary"
              className="gap-1.5 bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-100"
              data-testid="vendor-contracts-submitted-for-review"
            >
              <AlertTriangle className="h-3.5 w-3.5" />
              {submittedForReviewLabel(submittedForReview)}
            </Badge>
          )}
          {!isLoading && expiringSoon > 0 && expiringSoonWindowDays !== undefined && (
            <Badge
              variant="secondary"
              className="gap-1.5 bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-100"
            >
              <AlertTriangle className="h-3.5 w-3.5" />
              {expiringSoon} expiring in {expiringSoonWindowDays} days
            </Badge>
          )}
        </div>
      </div>

      <div className="mt-8 grid gap-6 border-y py-6 sm:grid-cols-2 lg:grid-cols-4">
        <HeroStat
          label="Total Contracts"
          value={isLoading ? null : String(totalContracts)}
          sublabel="All statuses"
          skeleton={<Skeleton className="h-9 w-28" />}
        />
        <HeroStat
          label="Active"
          value={isLoading ? null : String(activeCount)}
          sublabel="Currently in effect"
          tone="positive"
          skeleton={<Skeleton className="h-9 w-28" />}
        />
        <HeroStat
          label="Facilities Served"
          value={isLoading ? null : String(facilitiesServed)}
          sublabel="Across all contracts"
          skeleton={<Skeleton className="h-9 w-28" />}
        />
        <HeroStat
          label="Total Value"
          value={isLoading ? null : formatCurrency(totalValue)}
          sublabel="Lifetime commitment"
          skeleton={<Skeleton className="h-9 w-28" />}
        />
      </div>
    </section>
  )
}
