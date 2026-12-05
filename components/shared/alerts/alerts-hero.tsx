"use client"

import { Bell, Check, CheckCircle2 } from "lucide-react"

import { HeroStat } from "@/components/shared/stats/hero-stat"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { markAllReadTitle } from "@/lib/alerts/mark-all-read-title"

export interface AlertsHeroProps {
  offContractCount: number
  expiringCount: number
  rebatesDueCount: number
  totalUnresolved: number
  unreadCount: number
  onMarkAllRead: () => void
  isMarkingAllRead: boolean
}

export function AlertsHero({
  offContractCount,
  expiringCount,
  rebatesDueCount,
  totalUnresolved,
  unreadCount,
  onMarkAllRead,
  isMarkingAllRead,
}: AlertsHeroProps) {
  const hasCritical = offContractCount > 0
  const hasAny = totalUnresolved > 0

  const headline = hasAny
    ? `${totalUnresolved} unresolved${
        unreadCount > 0 ? ` · ${unreadCount} unread` : ""
      }${hasCritical ? ` · ${offContractCount} off-contract requiring attention` : ""}`
    : "You're all caught up"

  return (
    <section className="rounded-xl border bg-card p-6 shadow-sm sm:p-8">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-xs uppercase tracking-wider text-muted-foreground">
            <Bell className="h-3.5 w-3.5" />
            Alerts
          </div>
          <h2 className="text-balance text-xl font-semibold leading-tight sm:text-2xl">
            {headline}
          </h2>
          <p className="text-sm text-muted-foreground">
            Notifications about contracts, purchases, and rebates
          </p>
        </div>
        <div className="flex items-center gap-2">
          {hasAny ? (
            <Badge
              variant="secondary"
              className={
                hasCritical
                  ? "gap-1.5 bg-red-100 text-red-900 dark:bg-red-900/40 dark:text-red-100"
                  : "gap-1.5 bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-100"
              }
            >
              <Bell className="h-3.5 w-3.5" />
              {hasCritical ? "Action needed" : "Review pending"}
            </Badge>
          ) : (
            <Badge
              variant="secondary"
              className="gap-1.5 bg-emerald-100 text-emerald-900 dark:bg-emerald-900/40 dark:text-emerald-100"
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              All clear
            </Badge>
          )}
          <span title={markAllReadTitle(unreadCount)}>
            <Button
              variant="outline"
              size="sm"
              onClick={onMarkAllRead}
              disabled={isMarkingAllRead || unreadCount === 0}
            >
              <Check className="mr-2 h-4 w-4" />
              Mark All Read
            </Button>
          </span>
        </div>
      </div>

      <div className="mt-8 grid gap-6 border-y py-6 sm:grid-cols-2 lg:grid-cols-4">
        <HeroStat
          label="Off-Contract"
          value={String(offContractCount)}
          sublabel="Purchases outside active contracts"
          tone={offContractCount > 0 ? "negative" : "muted"}
        />
        <HeroStat
          label="Expiring"
          value={String(expiringCount)}
          sublabel="Contracts needing renewal"
          tone={expiringCount > 0 ? "warning" : "muted"}
        />
        <HeroStat
          label="Rebates Due"
          value={String(rebatesDueCount)}
          sublabel="Awaiting collection"
          tone={rebatesDueCount > 0 ? "positive" : "muted"}
        />
        <HeroStat
          label="Total Unresolved"
          value={String(totalUnresolved)}
          sublabel={unreadCount > 0 ? `${unreadCount} unread` : "All read"}
        />
      </div>
    </section>
  )
}
