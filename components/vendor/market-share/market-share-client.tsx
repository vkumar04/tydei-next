"use client"

import { useState, useMemo } from "react"
import { useQuery } from "@tanstack/react-query"
import { Skeleton } from "@/components/ui/skeleton"
import { PageHeader } from "@/components/shared/page-header"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { MarketShareCharts } from "./market-share-charts"
import { MarketShareHero } from "./market-share-hero"
import { getVendorMarketShare } from "@/lib/actions/vendor-analytics"
import {
  MARKET_SHARE_RANGES,
  MARKET_SHARE_RANGE_LABELS,
  isMarketShareRange,
  marketShareWindow,
  type MarketShareRange,
} from "@/lib/vendor/market-share-window"
import { queryKeys } from "@/lib/query-keys"
import { marketShareCategoryRows, marketShareDeltaPp } from "@/lib/vendor/market-share-rows"

import { CategoryTableSection } from "./sections/category-table-section"
import { CategoryBreakdownSection } from "./sections/category-breakdown-section"
import { GrowthOpportunitiesSection } from "./sections/growth-opportunities-section"
import { FacilityTableSection } from "./sections/facility-table-section"
import { CompetitorsSection } from "./sections/competitors-section"
import type {
  CategoryRow,
  FacilityRow,
  MarketShareStats,
} from "./sections/types"

interface MarketShareClientProps {
  vendorId: string
}

export function MarketShareClient({ vendorId }: MarketShareClientProps) {
  const [timeRange, setTimeRange] = useState<MarketShareRange>("ytd")

  const { data, isLoading } = useQuery({
    queryKey: queryKeys.vendorAnalytics.marketShare(vendorId, { timeRange }),
    queryFn: () => getVendorMarketShare(marketShareWindow(timeRange, new Date())),
  })

  const stats = useMemo<MarketShareStats | null>(() => {
    if (!data) return null
    const totalCategories = data.byCategory.length
    const totalVendorSpend = data.overall.vendorSpend
    const totalMarketSpend = data.overall.marketSpend
    const overallSharePct = Math.round(data.overall.sharePct * 10) / 10
    const activeContracts = data.activeContracts
    const revenueRank = data.revenueRank ?? 0
    return {
      totalCategories,
      overallSharePct,
      activeContracts,
      revenueRank,
      totalVendorSpend,
      totalMarketSpend,
      priorSharePct: data.prior ? Math.round(data.prior.sharePct * 10) / 10 : null,
      sharePctDeltaPp: marketShareDeltaPp(
        data.overall.sharePct,
        data.prior ? data.prior.sharePct : null,
      ),
    }
  }, [data])

  const categoryRows = useMemo<CategoryRow[]>(
    () => (data ? marketShareCategoryRows(data.byCategory) : []),
    [data],
  )

  const facilityRows = useMemo<FacilityRow[]>(() => {
    if (!data) return []
    return data.byFacility
      .map((f) => ({
        facility: f.facility,
        yourSpend: f.vendorSpend,
        totalSpend: f.marketSpend,
        sharePct: Math.round(f.sharePct * 10) / 10,
      }))
      .sort((a, b) => b.sharePct - a.sharePct)
  }, [data])

  return (
    <div className="space-y-6">
      <PageHeader
        title="Market Share Analysis"
        description="Your share in your categories, across categories and facilities"
        action={
          <Select
            value={timeRange}
            onValueChange={(v) => {
              if (isMarketShareRange(v)) setTimeRange(v)
            }}
          >
            <SelectTrigger className="w-[180px]" aria-label="Time range">
              <SelectValue placeholder="Time range" />
            </SelectTrigger>
            <SelectContent>
              {MARKET_SHARE_RANGES.map((r) => (
                <SelectItem key={r} value={r}>
                  {MARKET_SHARE_RANGE_LABELS[r]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        }
      />

      {isLoading || !data || !stats ? (
        <div className="space-y-6">
          <Skeleton className="h-[280px] rounded-xl" />
          <Skeleton className="h-10 w-[420px] rounded-md" />
          <Skeleton className="h-[400px] rounded-xl" />
        </div>
      ) : (
        <>
          <MarketShareHero stats={stats} categoryRows={categoryRows} />

          <Tabs defaultValue="overview">
            <TabsList>
              <TabsTrigger value="overview">Overview</TabsTrigger>
              <TabsTrigger value="categories">By Category</TabsTrigger>
              <TabsTrigger value="facilities">By Facility</TabsTrigger>
              <TabsTrigger value="competitors">Competitors</TabsTrigger>
            </TabsList>

            <TabsContent value="overview" className="space-y-6 mt-6">
              <MarketShareCharts data={data} />
              <GrowthOpportunitiesSection
                categoryRows={categoryRows}
                facilityRows={facilityRows}
              />
            </TabsContent>

            <TabsContent value="categories" className="space-y-6 mt-6">
              <CategoryTableSection categoryRows={categoryRows} stats={stats} />
              <CategoryBreakdownSection categoryRows={categoryRows} />
            </TabsContent>

            <TabsContent value="facilities" className="space-y-6 mt-6">
              <FacilityTableSection facilityRows={facilityRows} />
            </TabsContent>

            <TabsContent value="competitors" className="space-y-6 mt-6">
              <CompetitorsSection categoryRows={categoryRows} />
            </TabsContent>
          </Tabs>
        </>
      )}
    </div>
  )
}
