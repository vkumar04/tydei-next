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
import {
  VendorRenewalsControlBar,
  type VendorRenewalStage,
} from "./vendor-renewals-control-bar"

interface VendorRenewalsClientProps {
  vendorId: string
}

const STAGE_TABS: { value: VendorRenewalStage; label: string }[] = [
  { value: "upcoming", label: "Upcoming" },
  { value: "in_progress", label: "In Progress" },
  { value: "renewed", label: "Healthy" },
  { value: "expired", label: "Expired" },
]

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

function getStage(c: ExpiringContract): Exclude<VendorRenewalStage, "all"> {
  if (c.daysUntilExpiry < 0 || c.status === "expired") return "expired"
  if (c.daysUntilExpiry <= 90) return "in_progress"
  if (c.daysUntilExpiry <= 180) return "upcoming"
  return "renewed"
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

  const [stage, setStage] = useState<VendorRenewalStage>("upcoming")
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
    () => contracts.map((c) => ({ c, stage: getStage(c) })),
    [contracts],
  )

  const counts = useMemo(() => {
    const base = {
      all: contracts.length,
      upcoming: 0,
      in_progress: 0,
      renewed: 0,
      expired: 0,
    }
    for (const { stage: s } of contractStages) base[s] += 1
    return base
  }, [contracts, contractStages])

  const portfolioContractCount = portfolioData?.portfolio?.contractCount
  const heroStats = useMemo<VendorRenewalsHeroStats>(() => {
    const windows = bucketRenewalWindows(contracts.map((c) => c.daysUntilExpiry))
    const atRisk = contracts.filter(
      (c) => c.daysUntilExpiry >= 0 && c.daysUntilExpiry <= 90,
    ).length
    return {
      ...windows,
      atRisk,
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

  const contractsForStage = (s: VendorRenewalStage): ExpiringContract[] => {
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
          value={stage === "all" ? "upcoming" : stage}
          onValueChange={(v) => setStage(v as VendorRenewalStage)}
          className="w-full"
        >
          <TabsList>
            {STAGE_TABS.map((t) => (
              <TabsTrigger key={t.value} value={t.value}>
                {t.label} ({counts[t.value]})
              </TabsTrigger>
            ))}
          </TabsList>
          {STAGE_TABS.map((t) => (
            <TabsContent key={t.value} value={t.value} className="mt-4">
              <VendorRenewalPipeline
                vendorId={vendorId}
                contracts={contractsForStage(t.value)}
                emptyMessage={`No contracts in the ${t.label.toLowerCase()} stage`}
              />
            </TabsContent>
          ))}
        </Tabs>
      )}
    </div>
  )
}
