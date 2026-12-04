"use client"

import { useMemo, useState } from "react"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Card, CardContent } from "@/components/ui/card"
import { FileText } from "lucide-react"
import { toast } from "sonner"
import Link from "next/link"
import { keepPreviousData, useQuery } from "@tanstack/react-query"
import { useVendorContracts } from "@/hooks/use-vendor-contracts"
import { useVendorPendingContracts } from "@/hooks/use-pending-contracts"
import {
  VENDOR_RENEWALS_PORTFOLIO_FILTERS,
  VENDOR_RENEWALS_WINDOW_DAYS,
  VENDOR_RENEWALS_WINDOW_OPTIONS,
  renewalsQueries,
} from "@/hooks/vendor-renewals-queries"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import type { ExpiringContract } from "@/lib/actions/renewals"
import { bucketRenewalWindows } from "@/lib/renewals/hero-summary"
import { PageHeader } from "@/components/shared/page-header"
import { VendorRenewalPipeline } from "./vendor-renewal-pipeline"
import {
  VendorRenewalsHero,
  type VendorRenewalsHeroStats,
} from "./vendor-renewals-hero"
import { VendorRenewalsControlBar } from "./vendor-renewals-control-bar"
import {
  countVendorRenewalStages,
  DEFAULT_VENDOR_RENEWAL_STAGE,
  expiringWithin90Days,
  VENDOR_RENEWAL_STAGES,
  vendorRenewalStage,
  type VendorRenewalStageFilter,
} from "@/lib/renewals/vendor-stages"

interface VendorRenewalsClientProps {
  vendorId: string
}

function exportRenewalsCalendar() {
  try {
    window.location.href = "/api/renewals/export"
    toast.success("Calendar exported", {
      description: "Downloading .ics — import into your calendar app",
    })
  } catch {
    toast.error("Export failed", {
      description: "Could not generate calendar file",
    })
  }
}

export function VendorRenewalsClient({ vendorId }: VendorRenewalsClientProps) {
  const [windowDays, setWindowDays] = useState<number>(VENDOR_RENEWALS_WINDOW_DAYS)
  const { data, isLoading } = useQuery({
    ...renewalsQueries.expiring(vendorId, windowDays, "vendor"),
    placeholderData: keepPreviousData,
  })
  const windowLabel =
    VENDOR_RENEWALS_WINDOW_OPTIONS.find((o) => o.days === windowDays)?.label.toLowerCase() ??
    `next ${windowDays} days`
  const windowControl = (
    <Select value={String(windowDays)} onValueChange={(v) => setWindowDays(Number(v))}>
      <SelectTrigger className="w-[180px]" aria-label="Renewal window">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {VENDOR_RENEWALS_WINDOW_OPTIONS.map((o) => (
          <SelectItem key={o.days} value={String(o.days)}>
            {o.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
  const { data: portfolioData } = useVendorContracts(vendorId, VENDOR_RENEWALS_PORTFOLIO_FILTERS)
  const { data: pendingData } = useVendorPendingContracts(vendorId)
  const inFlightPendingCount = useMemo(
    () =>
      (pendingData ?? []).filter(
        (pc) =>
          pc.status === "draft" ||
          pc.status === "submitted" ||
          pc.status === "revision_requested",
      ).length,
    [pendingData],
  )
  const contracts: ExpiringContract[] = useMemo(() => data ?? [], [data])

  const [stage, setStage] = useState<VendorRenewalStageFilter>(
    DEFAULT_VENDOR_RENEWAL_STAGE,
  )
  const [facilityFilter, setFacilityFilter] = useState<string>("all")
  const [search, setSearch] = useState("")

  const facilities = useMemo(
    () =>
      [
        ...new Set(
          contracts.map((c) => c.facilityName).filter((n): n is string => !!n),
        ),
      ].sort(),
    [contracts],
  )

  const contractStages = useMemo(
    () => contracts.map((c) => ({ c, stage: vendorRenewalStage(c) })),
    [contracts],
  )

  const counts = useMemo(() => countVendorRenewalStages(contracts), [contracts])

  const portfolioContractCount = portfolioData?.portfolio?.contractCount
  const heroStats = useMemo<VendorRenewalsHeroStats>(() => {
    const windows = bucketRenewalWindows(contracts.map((c) => c.daysUntilExpiry))
    return {
      ...windows,
      expiringWithin90: expiringWithin90Days(contracts),
      totalContracts:
        portfolioContractCount === undefined
          ? null
          : portfolioContractCount + inFlightPendingCount,
    }
  }, [contracts, portfolioContractCount, inFlightPendingCount])

  const filteredByChrome = useMemo(() => {
    const needle = search.trim().toLowerCase()
    return contractStages.filter(({ c }) => {
      if (facilityFilter !== "all" && c.facilityName !== facilityFilter)
        return false
      if (!needle) return true
      return (
        c.name.toLowerCase().includes(needle) ||
        (c.facilityName?.toLowerCase().includes(needle) ?? false) ||
        (c.contractNumber?.toLowerCase().includes(needle) ?? false)
      )
    })
  }, [contractStages, facilityFilter, search])

  const contractsForStage = (s: VendorRenewalStageFilter): ExpiringContract[] => {
    if (s === "all") return filteredByChrome.map((x) => x.c)
    return filteredByChrome.filter((x) => x.stage === s).map((x) => x.c)
  }

  if (!isLoading && contracts.length === 0) {
    return (
      <div className="space-y-6">
        <PageHeader
          title="Contract Renewals"
          description="Track and manage upcoming contract renewals across all facilities"
          action={windowControl}
        />
        <Card>
          <CardContent className="flex flex-col items-center justify-center py-12">
            <FileText className="h-12 w-12 text-muted-foreground/50 mb-4" />
            <h3 className="text-lg font-semibold mb-2">No Expiring Contracts</h3>
            <p className="text-muted-foreground text-center max-w-md mb-4">
              No contracts expire in the {windowLabel}. Choose a longer window
              above, or check back later.
            </p>
            <Button asChild>
              <Link href="/vendor/contracts">View All Contracts</Link>
            </Button>
          </CardContent>
        </Card>
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Contract Renewals</h1>
          <p className="text-sm text-muted-foreground">
            Track and manage upcoming contract renewals across all facilities.
          </p>
        </div>
        {windowControl}
      </div>

      <VendorRenewalsControlBar
        stage={stage}
        onStageChange={setStage}
        facilities={facilities}
        facilityFilter={facilityFilter}
        onFacilityFilterChange={setFacilityFilter}
        search={search}
        onSearchChange={setSearch}
        onExportCalendar={exportRenewalsCalendar}
        counts={counts}
      />

      {isLoading ? (
        <Skeleton className="h-[260px] rounded-xl" />
      ) : (
        <VendorRenewalsHero stats={heroStats} />
      )}

      {isLoading ? (
        <Skeleton className="h-[400px] rounded-xl" />
      ) : (
        <Tabs
          value={stage === "all" ? DEFAULT_VENDOR_RENEWAL_STAGE : stage}
          onValueChange={(v) => setStage(v as VendorRenewalStageFilter)}
          className="w-full"
        >
          <TabsList>
            {VENDOR_RENEWAL_STAGES.map((t) => (
              <TabsTrigger key={t.value} value={t.value}>
                {t.label} ({counts[t.value]})
              </TabsTrigger>
            ))}
          </TabsList>
          {VENDOR_RENEWAL_STAGES.map((t) => (
            <TabsContent key={t.value} value={t.value} className="mt-4">
              <VendorRenewalPipeline
                vendorId={vendorId}
                contracts={contractsForStage(t.value)}
                emptyMessage={`No contracts ${t.value === "expired" ? "expired" : t.label.toLowerCase()}`}
              />
            </TabsContent>
          ))}
        </Tabs>
      )}
    </div>
  )
}
