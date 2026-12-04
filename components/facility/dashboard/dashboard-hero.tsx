"use client"

import { AlertTriangle, LayoutDashboard } from "lucide-react"
import { HeroStat } from "@/components/shared/stats/hero-stat"
import { Badge } from "@/components/ui/badge"
import { formatCurrency, formatNumber } from "@/lib/formatting"
import { RebateCapitalBreakdown } from "@/components/shared/stats/rebate-capital-breakdown"
import type { DashboardRebateSplit } from "@/lib/dashboard/rebate-agg"

export interface DashboardHeroProps {
  totalContracts: number
  activeContracts: number
  totalContractValue: number
  totalSpendYTD: number
  onContractSpendYTD: number
  totalRebatesEarnedYTD: number
  totalRebatesCollectedYTD: number
  rebateCollectionRateYTD: number
  rebateCollectionRateLifetime: number
  totalRebatesEarnedLifetime: number
  rebateSplit?: DashboardRebateSplit
  pendingAlerts: number
}

export function formatCollectionRate(rate: number): string {
  const pct = Math.min(1, Math.max(0, Number.isFinite(rate) ? rate : 0)) * 100
  return `${pct.toFixed(pct >= 10 || pct === 0 ? 0 : 1)}%`
}

function percent(part: number, whole: number): string {
  if (whole <= 0) return "0%"
  const pct = (part / whole) * 100
  return `${pct.toFixed(pct >= 10 ? 0 : 1)}%`
}

export function DashboardHero({
  totalContracts,
  activeContracts,
  totalContractValue,
  totalSpendYTD,
  onContractSpendYTD,
  totalRebatesEarnedYTD,
  totalRebatesCollectedYTD,
  rebateCollectionRateYTD,
  rebateCollectionRateLifetime,
  totalRebatesEarnedLifetime,
  rebateSplit,
  pendingAlerts,
}: DashboardHeroProps) {
  const onContractPct = percent(onContractSpendYTD, totalSpendYTD)
  const collectionRate = formatCollectionRate(rebateCollectionRateYTD)
  const lifetimeCollectionRate = formatCollectionRate(rebateCollectionRateLifetime)

  return (
    <section className="rounded-xl border bg-card p-6 shadow-sm sm:p-8">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-xs uppercase tracking-wider text-muted-foreground">
            <LayoutDashboard className="h-3.5 w-3.5" />
            Facility overview
          </div>
          <h2 className="text-balance text-xl font-semibold leading-tight sm:text-2xl">
            {formatCurrency(totalSpendYTD)} YTD spend tracked across{" "}
            {formatNumber(totalContracts)}{" "}
            {totalContracts === 1 ? "contract" : "contracts"}
            {" · "}
            <span className="text-muted-foreground">
              {formatCurrency(totalContractValue)} lifetime value
            </span>
          </h2>
        </div>
        {pendingAlerts > 0 && (
          <Badge
            variant="secondary"
            className="gap-1.5 bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-100"
          >
            <AlertTriangle className="h-3.5 w-3.5" />
            {pendingAlerts} pending alert{pendingAlerts === 1 ? "" : "s"}
          </Badge>
        )}
      </div>

      <div className="mt-8 grid gap-6 border-y py-6 sm:grid-cols-2 lg:grid-cols-4">
        <HeroStat
          label="Active Contracts"
          value={formatNumber(activeContracts)}
          sublabel={`of ${formatNumber(totalContracts)} total`}
          tone="positive"
        />
        <HeroStat
          label="Total Spend"
          value={formatCurrency(totalSpendYTD)}
          sublabel={`${formatCurrency(onContractSpendYTD)} On Contract · ${onContractPct} YTD spend`}
          tone={
            totalSpendYTD === 0
              ? "muted"
              : onContractSpendYTD / Math.max(totalSpendYTD, 1) >= 0.5
                ? "positive"
                : "negative"
          }
        />
        <HeroStat
          label={rebateSplit ? "Rebates (cash + capital)" : "Rebates"}
          value={formatCurrency(totalRebatesEarnedYTD)}
          sublabel={`Earned YTD · ${collectionRate} collected of rebates earned this year · ${lifetimeCollectionRate} lifetime · ${formatCurrency(totalRebatesCollectedYTD)} received YTD across all periods · ${formatCurrency(totalRebatesEarnedLifetime)} earned lifetime`}
          tone="muted"
        />
        <HeroStat
          label="Pending Alerts"
          value={formatNumber(pendingAlerts)}
          sublabel={pendingAlerts === 0 ? "All clear" : "Review in Alerts tab"}
          tone={pendingAlerts === 0 ? "positive" : "negative"}
        />
      </div>
      {rebateSplit ? (
        <RebateCapitalBreakdown
          className="mt-6"
          columns={[
            { key: "earnedYTD", label: "Earned YTD", split: rebateSplit.earnedYTD },
            { key: "collectedYTD", label: "Received YTD", split: rebateSplit.collectedYTD },
            {
              key: "earnedLifetime",
              label: "Earned lifetime",
              split: rebateSplit.earnedLifetime,
            },
            {
              key: "collectedLifetime",
              label: "Received lifetime",
              split: rebateSplit.collectedLifetime,
            },
          ]}
        />
      ) : null}
    </section>
  )
}
