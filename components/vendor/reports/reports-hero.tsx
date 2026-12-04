"use client"

import { FileText } from "lucide-react"
import { HeroStat } from "@/components/shared/stats/hero-stat"
import { formatNumber } from "@/lib/formatting"

export interface VendorReportsHeroProps {
  reportTypeCount: number
}

export const VENDOR_REPORT_TYPES_LABEL = "Report types"

export function VendorReportsHero({ reportTypeCount }: VendorReportsHeroProps) {
  return (
    <section className="rounded-xl border bg-card p-6 shadow-sm sm:p-8">
      <div className="space-y-1">
        <div className="flex items-center gap-2 text-xs uppercase tracking-wider text-muted-foreground">
          <FileText className="h-3.5 w-3.5" />
          Reports
        </div>
        <h2 className="text-balance text-xl font-semibold leading-tight sm:text-2xl">
          Pick a report type below to generate it.
        </h2>
      </div>

      <div className="mt-8 grid gap-6 border-y py-6 sm:grid-cols-2 lg:grid-cols-4">
        <HeroStat
          label={VENDOR_REPORT_TYPES_LABEL}
          value={formatNumber(reportTypeCount)}
          sublabel="available to generate"
        />
      </div>
    </section>
  )
}
