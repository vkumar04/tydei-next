"use client"

import { CalendarRange } from "lucide-react"
import { HeroStat } from "@/components/shared/stats/hero-stat"
import { Badge } from "@/components/ui/badge"
import {
  commitmentAtRiskSublabel,
  renewalsHeadline,
} from "@/lib/renewals/hero-summary"

export interface RenewalsHeroStats {
  overdue: number
  expiring30: number
  expiring60: number
  expiring90: number
  atRisk: number
  withCommitmentData: number
  totalContracts: number
  criticalUnstarted: number
}

export interface RenewalsHeroProps {
  stats: RenewalsHeroStats
}

export function RenewalsHero({ stats }: RenewalsHeroProps) {
  const {
    overdue,
    expiring30,
    expiring60,
    expiring90,
    atRisk,
    withCommitmentData,
    totalContracts,
    criticalUnstarted,
  } = stats

  const statusLabel =
    criticalUnstarted > 0
      ? `${criticalUnstarted} need${criticalUnstarted === 1 ? "s" : ""} action`
      : expiring30 > 0
        ? `${expiring30} expiring in 30d`
        : totalContracts > 0
          ? "On track"
          : "No contracts"
  const statusTone =
    criticalUnstarted > 0
      ? "bg-red-100 text-red-900 dark:bg-red-900/40 dark:text-red-100"
      : expiring30 > 0
        ? "bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-100"
        : totalContracts > 0
          ? "bg-emerald-100 text-emerald-900 dark:bg-emerald-900/40 dark:text-emerald-100"
          : "bg-muted text-muted-foreground"

  const headline = renewalsHeadline({
    totalContracts,
    overdue,
    expiring30,
    expiring60,
    expiring90,
  })

  return (
    <section className="rounded-xl border bg-card p-6 shadow-sm sm:p-8">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-xs uppercase tracking-wider text-muted-foreground">
            <CalendarRange className="h-3.5 w-3.5" />
            Renewals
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
          label="Expiring in 30 Days"
          value={expiring30.toString()}
          sublabel={
            overdue > 0
              ? `+${overdue} already expired`
              : expiring30 > 0
                ? "immediate attention"
                : "none in window"
          }
          tone={expiring30 > 0 || overdue > 0 ? "negative" : "muted"}
        />
        <HeroStat
          label="Expiring in 60 Days"
          value={expiring60.toString()}
          sublabel={expiring60 > 0 ? "plan negotiations" : "none in window"}
          tone={expiring60 > 0 ? "positive" : "muted"}
        />
        <HeroStat
          label="Expiring in 90 Days"
          value={expiring90.toString()}
          sublabel={expiring90 > 0 ? "early planning" : "none in window"}
        />
        <HeroStat
          label="At-Risk"
          value={atRisk.toString()}
          sublabel={commitmentAtRiskSublabel(atRisk, withCommitmentData)}
          tone={
            atRisk > 0 ? "negative" : withCommitmentData > 0 ? "positive" : "muted"
          }
        />
      </div>
    </section>
  )
}
