"use client"

import { AlertTriangle, FileText } from "lucide-react"
import { HeroStat } from "@/components/shared/stats/hero-stat"
import { Badge } from "@/components/ui/badge"
import { Skeleton } from "@/components/ui/skeleton"
import { formatCurrency } from "@/lib/formatting"

export interface ContractsHeroProps {
  totalContracts: number
  activeCount: number
  totalValue: number
  rebatesYTD: number
  expiringSoon: number
  expiringSoonWindowDays?: number
  scopeLabel: string
  isLoading?: boolean
}

export function ContractsHero({
  totalContracts,
  activeCount,
  totalValue,
  rebatesYTD,
  expiringSoon,
  expiringSoonWindowDays,
  scopeLabel,
  isLoading,
}: ContractsHeroProps) {
  return (
    <section className="rounded-xl border bg-card p-6 shadow-sm sm:p-8">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-xs uppercase tracking-wider text-muted-foreground">
            <FileText className="h-3.5 w-3.5" />
            Contracts portfolio
          </div>
          <h2 className="text-balance text-xl font-semibold leading-tight sm:text-2xl">
            {isLoading ? (
              <Skeleton className="h-7 w-72" />
            ) : (
              <>
                {totalContracts}{" "}
                {totalContracts === 1 ? "contract" : "contracts"}
                {" · "}
                <span className="text-muted-foreground">{scopeLabel}</span>
              </>
            )}
          </h2>
        </div>
        <div className="flex items-center gap-2">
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
          sublabel="Across current scope"
          skeleton={<Skeleton className="h-9 w-28" />}
        />
        <HeroStat
          label="Active"
          value={isLoading ? null : String(activeCount)}
          sublabel="Across current scope"
          tone="positive"
          skeleton={<Skeleton className="h-9 w-28" />}
        />
        <HeroStat
          label="Total Value"
          value={isLoading ? null : formatCurrency(totalValue)}
          sublabel="Lifetime commitment"
          skeleton={<Skeleton className="h-9 w-28" />}
        />
        <HeroStat
          label="Rebates Earned (YTD)"
          value={isLoading ? null : formatCurrency(rebatesYTD)}
          sublabel="Closed periods only"
          tone="positive"
          skeleton={<Skeleton className="h-9 w-28" />}
        />
      </div>
    </section>
  )
}
