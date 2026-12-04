"use client"

import { Building2, ShieldCheck } from "lucide-react"
import { HeroStat } from "@/components/shared/stats/hero-stat"
import { Badge } from "@/components/ui/badge"
import { Skeleton } from "@/components/ui/skeleton"
import { formatCurrency, formatNumber } from "@/lib/formatting"
import { RebateCapitalBreakdown } from "@/components/shared/stats/rebate-capital-breakdown"
import { VENDOR_CAPITAL_SPLIT_NOTE } from "@/lib/vendor/contract-header-labels"
import type { RebateCapitalSplit } from "@/lib/contracts/rebate-capital-filter"
import {
  submittedForReviewLabel,
  type VendorSubmittedForReview,
} from "@/lib/vendor/submitted-for-review-label"
import {
  vendorDashboardSalesStat,
  type VendorSalesBasis,
} from "@/lib/vendor/market-share-labels"

export interface VendorDashboardHeroProps {
  vendorName: string
  activeContracts: number
  totalContracts: number
  submittedForReview?: VendorSubmittedForReview
  salesBasis: VendorSalesBasis
  salesTrailing12Mo: number
  totalSpend: number
  totalRebates: number
  totalRebatesSplit?: RebateCapitalSplit
  activeFacilities: number
  marketSharePercent: number
  isLoading?: boolean
}

function activeContractsSublabel(
  totalContracts: number,
  submittedForReview: VendorSubmittedForReview | undefined,
): string {
  const total = `of ${formatNumber(totalContracts)} total`
  const submitted = submittedForReview ? submittedForReviewLabel(submittedForReview) : null
  return submitted ? `${total} · ${submitted}` : total
}

export function VendorDashboardHero({
  vendorName,
  activeContracts,
  totalContracts,
  submittedForReview,
  salesBasis,
  salesTrailing12Mo,
  totalSpend,
  totalRebates,
  totalRebatesSplit,
  activeFacilities,
  marketSharePercent,
  isLoading,
}: VendorDashboardHeroProps) {
  const salesStat = vendorDashboardSalesStat({
    basis: salesBasis,
    salesTrailing12Mo,
    lifetime: totalSpend,
    categorySharePct: marketSharePercent,
  })
  return (
    <section className="rounded-xl border bg-card p-6 shadow-sm sm:p-8">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-xs uppercase tracking-wider text-muted-foreground">
            <Building2 className="h-3.5 w-3.5" />
            Vendor overview
          </div>
          <h2 className="text-balance text-xl font-semibold leading-tight sm:text-2xl">
            {isLoading ? (
              <Skeleton className="h-7 w-80" />
            ) : (
              <>
                {vendorName}
                {" · "}
                <span className="text-muted-foreground">
                  {formatNumber(activeContracts)} active{" "}
                  {activeContracts === 1 ? "contract" : "contracts"} across{" "}
                  {formatNumber(activeFacilities)}{" "}
                  {activeFacilities === 1 ? "facility" : "facilities"}
                </span>
              </>
            )}
          </h2>
        </div>
        <Badge
          variant="secondary"
          className="gap-1.5 bg-primary/10 text-primary dark:bg-primary/20"
        >
          <ShieldCheck className="h-3.5 w-3.5" />
          Aggregated view
        </Badge>
      </div>

      <div className="mt-8 grid gap-6 border-y py-6 sm:grid-cols-2 lg:grid-cols-4">
        <HeroStat
          label="Active Contracts"
          value={isLoading ? null : formatNumber(activeContracts)}
          sublabel={activeContractsSublabel(totalContracts, submittedForReview)}
          tone="positive"
          skeleton={<Skeleton className="h-9 w-28" />}
        />
        <HeroStat
          label="Active Facilities"
          value={isLoading ? null : formatNumber(activeFacilities)}
          sublabel="With active contracts"
          skeleton={<Skeleton className="h-9 w-28" />}
        />
        <HeroStat
          label={salesStat.label}
          value={isLoading ? null : formatCurrency(salesStat.value)}
          sublabel={salesStat.sublabel}
          tone={
            salesBasis === "purchases" && marketSharePercent >= 10
              ? "positive"
              : "muted"
          }
          skeleton={<Skeleton className="h-9 w-28" />}
        />
        <HeroStat
          label={totalRebatesSplit ? "Rebates Earned (cash + capital)" : "Rebates Earned"}
          value={isLoading ? null : formatCurrency(totalRebates)}
          sublabel="Lifetime across facilities"
          tone="positive"
          skeleton={<Skeleton className="h-9 w-28" />}
        />
      </div>

      {totalRebatesSplit && !isLoading ? (
        <RebateCapitalBreakdown
          className="mt-6"
          columns={[
            { key: "earnedLifetime", label: "Earned lifetime", split: totalRebatesSplit },
          ]}
          note={VENDOR_CAPITAL_SPLIT_NOTE}
        />
      ) : null}

      <p className="mt-4 text-xs text-muted-foreground">
        You are viewing aggregated data. Individual facility pricing and
        competitor details are not visible.
      </p>
    </section>
  )
}
