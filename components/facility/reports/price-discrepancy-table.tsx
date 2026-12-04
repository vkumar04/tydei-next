"use client"

import { useState, useMemo } from "react"
import { useQuery } from "@tanstack/react-query"
import type { ColumnDef } from "@/components/shared/tables/table-features"
import { DataTable } from "@/components/shared/tables/data-table"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Skeleton } from "@/components/ui/skeleton"
import { formatCurrency, formatNumber, formatPercent } from "@/lib/formatting"
import { queryKeys } from "@/lib/query-keys"
import { getPriceDiscrepancySummary } from "@/lib/actions/reports"
import {
  cogPriceVarianceBand,
  type CogVarianceBand,
} from "@/lib/contracts/cog-variance-band"
import { cn } from "@/lib/utils"
import {
  PRICE_VARIANCE_REVIEW_PCT,
  PRICE_VARIANCE_VIOLATION_PCT,
} from "@/lib/contracts/price-variance"
import {
  SAVINGS_SUPPRESSED_DETAIL,
  SAVINGS_SUPPRESSED_SHORT,
  type SavingsSuppressedReason,
} from "@/lib/cog/savings"
import {
  Search,
  AlertTriangle,
  TrendingDown,
  TrendingUp,
  DollarSign,
  FileWarning,
  ExternalLink,
} from "lucide-react"
import Link from "next/link"

export interface PriceDiscrepancy {
  id: string
  invoiceId: string
  invoiceNumber: string
  vendorName: string
  vendorId: string
  itemDescription: string
  vendorItemNo: string | null
  invoicePrice: number
  contractPrice: number | null
  variancePercent: number | null
  quantity: number
  totalLineCost: number
  varianceBand: CogVarianceBand | null
  uomMismatch: boolean
  priceDiscrepancyReason?: SavingsSuppressedReason | null
}

export type DiscrepancyType =
  | "match"
  | "overcharge"
  | "undercharge"
  | "no_contract"
  | "needs_review"

export type DiscrepancyTypeFilter = DiscrepancyType | "all"

export const DISCREPANCY_TYPE_LABEL: Record<DiscrepancyType, string> = {
  overcharge: "Overcharge",
  undercharge: "Undercharge",
  no_contract: "No Contract",
  match: "Match",
  needs_review: "Needs Review",
}

export function classifyDiscrepancy(d: PriceDiscrepancy): DiscrepancyType {
  if (d.contractPrice == null) return "no_contract"
  if (d.priceDiscrepancyReason) return "needs_review"
  const variance = d.invoicePrice - d.contractPrice
  if (variance > 0) return "overcharge"
  if (variance < 0) return "undercharge"
  return "match"
}

export function lineVarianceDollar(d: PriceDiscrepancy): number | null {
  if (d.contractPrice == null || d.priceDiscrepancyReason) return null
  if (!(d.quantity > 0)) return null
  return (d.invoicePrice - d.contractPrice) * d.quantity
}

function getVarianceBand(d: PriceDiscrepancy): CogVarianceBand | null {
  if (d.contractPrice == null || d.priceDiscrepancyReason) return null
  return cogPriceVarianceBand(d.invoicePrice, d.contractPrice).band
}

export const V0_BAND_LABEL: Record<CogVarianceBand, string> = {
  significant_overcharge: `Violation (over ${PRICE_VARIANCE_VIOLATION_PCT}%)`,
  minor_overcharge: `Review (over ${PRICE_VARIANCE_REVIEW_PCT}–${PRICE_VARIANCE_VIOLATION_PCT}%)`,
  at_contract: `Within tolerance (±${PRICE_VARIANCE_REVIEW_PCT}%)`,
  minor_discount: `Discount ${PRICE_VARIANCE_REVIEW_PCT}–${PRICE_VARIANCE_VIOLATION_PCT}%`,
  significant_discount: `Discount over ${PRICE_VARIANCE_VIOLATION_PCT}%`,
}

const V0_BAND_BADGE_CLASS: Record<CogVarianceBand, string | null> = {
  significant_overcharge:
    "bg-red-500/15 text-red-600 dark:text-red-400 border-0",
  minor_overcharge:
    "bg-orange-500/15 text-orange-600 dark:text-orange-400 border-0",
  at_contract: null,
  minor_discount:
    "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-0",
  significant_discount:
    "bg-emerald-600/20 text-emerald-700 dark:text-emerald-300 border-0",
}

export function bandBadge(band: CogVarianceBand | null) {
  if (band == null) return <span className="text-muted-foreground">—</span>
  const className = V0_BAND_BADGE_CLASS[band]
  return className == null ? (
    <Badge variant="secondary">{V0_BAND_LABEL[band]}</Badge>
  ) : (
    <Badge className={className}>{V0_BAND_LABEL[band]}</Badge>
  )
}

const DISCREPANCY_TYPE_BADGE_CLASS: Record<DiscrepancyType, string | null> = {
  overcharge: "bg-red-100 text-red-700 dark:bg-red-900 dark:text-red-300 border-0",
  undercharge:
    "bg-green-100 text-green-700 dark:bg-green-900 dark:text-green-300 border-0",
  no_contract:
    "bg-yellow-100 text-yellow-700 dark:bg-yellow-900 dark:text-yellow-300 border-0",
  match: null,
  needs_review: null,
}

export function getTypeBadge(type: DiscrepancyType) {
  const className = DISCREPANCY_TYPE_BADGE_CLASS[type]
  return className == null ? (
    <Badge variant="secondary">{DISCREPANCY_TYPE_LABEL[type]}</Badge>
  ) : (
    <Badge className={className}>{DISCREPANCY_TYPE_LABEL[type]}</Badge>
  )
}

export function discrepancyTypeFilterValue(row: {
  _type: DiscrepancyType
}): string {
  return DISCREPANCY_TYPE_LABEL[row._type]
}

export function varianceBandFilterValue(row: {
  _band: CogVarianceBand | null
}): string {
  return row._band == null ? "" : V0_BAND_LABEL[row._band]
}

export const DISCREPANCY_TYPE_OPTIONS: {
  value: DiscrepancyTypeFilter
  label: string
}[] = [
  { value: "all", label: "All Types" },
  ...(["overcharge", "undercharge", "no_contract", "needs_review"] as const).map((value) => ({
    value,
    label: DISCREPANCY_TYPE_LABEL[value],
  })),
]

type DiscrepancySummary = Awaited<
  ReturnType<typeof getPriceDiscrepancySummary>
>

export function buildDiscrepancySampleNotice(input: {
  pricedLoaded: number
  pricedTotal: number | null | undefined
  pricedCap: number | null | undefined
  heldLoaded: number
  heldTotal: number | null | undefined
  heldCap: number | null | undefined
}): string | null {
  const pricedTotal = input.pricedTotal ?? null
  const heldTotal = input.heldTotal ?? null
  if (pricedTotal == null || heldTotal == null) return null
  const pricedCut = pricedTotal > input.pricedLoaded
  const heldCut = heldTotal > input.heldLoaded
  if (!pricedCut && !heldCut) return null
  const pricedNote = pricedCut
    ? `Showing ${formatNumber(input.pricedLoaded)} of ${formatNumber(pricedTotal)} priced discrepancies, ` +
      `ordered by variance % descending — the largest overcharges first, with ` +
      `undercharges and off-contract rows dropped first, so these rows are a ` +
      `biased sample rather than a representative one.`
    : `Showing all ${formatNumber(pricedTotal)} priced discrepancies.`
  const heldNote =
    heldTotal === 0
      ? ""
      : heldCut
        ? ` Showing ${formatNumber(input.heldLoaded)} of ${formatNumber(heldTotal)} lines held for review ` +
          `(unit mismatch or exceeds spend), largest line cost first.`
        : ` Showing all ${formatNumber(heldTotal)} lines held for review (unit mismatch or exceeds spend).`
  const capNote =
    input.pricedCap != null && input.heldCap != null
      ? ` This table and the CSV export are capped at ${formatNumber(input.pricedCap)} priced rows ` +
        `and ${formatNumber(input.heldCap)} held rows.`
      : " This table and the CSV export are capped."
  return (
    pricedNote +
    heldNote +
    ` The totals above cover all ${formatNumber(pricedTotal + heldTotal)}.` +
    capNote
  )
}

export function buildDiscrepancyTotalSubtitle(
  withoutDollarImpact: number | null | undefined,
): string {
  const leftover = withoutDollarImpact ?? 0
  return leftover > 0
    ? `facility-wide · ${formatNumber(leftover)} with no dollar impact`
    : "facility-wide"
}

function SummaryCards({
  summary,
  isLoading,
}: {
  summary: DiscrepancySummary | undefined
  isLoading: boolean
}) {
  const cards = [
    {
      title: "Total Discrepancies",
      value: summary ? formatNumber(summary.totalDiscrepancies) : null,
      subtitle: summary
        ? buildDiscrepancyTotalSubtitle(summary.withoutDollarImpact)
        : undefined,
      icon: AlertTriangle,
      iconColor: "text-amber-500",
      iconBg: "bg-amber-50 dark:bg-amber-950",
    },
    {
      title: "Total Overcharges",
      value: summary ? formatCurrency(summary.overcharges.amount, true) : null,
      subtitle: summary
        ? `${formatNumber(summary.overcharges.count)} items · facility-wide`
        : undefined,
      icon: TrendingUp,
      iconColor: "text-red-500",
      iconBg: "bg-red-50 dark:bg-red-950",
    },
    {
      title: "Total Undercharges",
      value: summary ? formatCurrency(summary.undercharges.amount, true) : null,
      subtitle: summary
        ? `${formatNumber(summary.undercharges.count)} items · facility-wide`
        : undefined,
      icon: TrendingDown,
      iconColor: "text-green-500",
      iconBg: "bg-green-50 dark:bg-green-950",
    },
    {
      title: "Est. Savings",
      value: summary ? formatCurrency(summary.estimatedSavings, true) : null,
      subtitle: "facility-wide, if the overcharges are corrected",
      icon: DollarSign,
      iconColor: "text-blue-500",
      iconBg: "bg-blue-50 dark:bg-blue-950",
    },
  ]

  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
      {cards.map((card) => {
        const Icon = card.icon
        return (
          <Card key={card.title}>
            <CardContent className="p-4">
              <div className="flex items-start justify-between">
                <div className="space-y-1">
                  <p className="text-sm text-muted-foreground">{card.title}</p>
                  {card.value == null ? (
                    isLoading ? (
                      <Skeleton className="h-8 w-24" />
                    ) : (
                      <p
                        className="text-2xl font-bold tracking-tight text-muted-foreground"
                        title="Facility-wide total unavailable"
                      >
                        —
                      </p>
                    )
                  ) : (
                    <p className="text-2xl font-bold tracking-tight">
                      {card.value}
                    </p>
                  )}
                  {card.value != null && card.subtitle && (
                    <p className="text-xs text-muted-foreground">
                      {card.subtitle}
                    </p>
                  )}
                </div>
                <div className={cn("rounded-lg p-2.5", card.iconBg)}>
                  <Icon className={cn("h-5 w-5", card.iconColor)} />
                </div>
              </div>
            </CardContent>
          </Card>
        )
      })}
    </div>
  )
}

function buildColumns(): ColumnDef<
  PriceDiscrepancy & {
    _type: DiscrepancyType
    _varianceDollar: number | null
    _band: CogVarianceBand | null
  }
>[] {
  return [
    {
      accessorKey: "itemDescription",
      header: "Item",
      meta: { filterVariant: "text", filterLabel: "Item" },
      cell: ({ row }) => (
        <div className="max-w-[200px]">
          <p className="font-medium truncate">{row.original.itemDescription}</p>
          {row.original.vendorItemNo && (
            <p className="text-xs text-muted-foreground">
              #{row.original.vendorItemNo}
            </p>
          )}
        </div>
      ),
    },
    {
      accessorKey: "vendorName",
      header: "Vendor",
      meta: { filterVariant: "select", filterLabel: "Vendor" },
      cell: ({ row }) => (
        <span className="text-sm">{row.original.vendorName}</span>
      ),
    },
    {
      accessorKey: "contractPrice",
      header: "Contract Price",
      meta: { filterVariant: "range", filterLabel: "Contract $" },
      accessorFn: (row) =>
        row.contractPrice == null ? NaN : Number(row.contractPrice),
      cell: ({ row }) => {
        const v = row.original.contractPrice
        return v != null ? (
          <span className="font-mono text-sm">{formatCurrency(v, true)}</span>
        ) : (
          <span className="text-muted-foreground">--</span>
        )
      },
    },
    {
      accessorKey: "invoicePrice",
      header: "Actual Price",
      meta: { filterVariant: "range", filterLabel: "Actual $" },
      accessorFn: (row) => Number(row.invoicePrice),
      cell: ({ row }) => {
        const type = row.original._type
        return (
          <span
            className={cn(
              "font-mono text-sm font-medium",
              type === "overcharge" && "text-red-600 dark:text-red-400",
              type === "undercharge" && "text-green-600 dark:text-green-400"
            )}
          >
            {formatCurrency(row.original.invoicePrice, true)}
          </span>
        )
      },
    },
    {
      accessorKey: "_varianceDollar",
      header: "Variance $ (line)",
      meta: { filterVariant: "range", filterLabel: "Variance $" },
      accessorFn: (row) =>
        row._varianceDollar == null ? NaN : Number(row._varianceDollar),
      cell: ({ row }) => {
        const v = row.original._varianceDollar
        if (v == null) return <span className="text-muted-foreground">--</span>
        const isPositive = v > 0
        return (
          <span
            className={cn(
              "font-mono text-sm font-medium",
              isPositive
                ? "text-red-600 dark:text-red-400"
                : "text-green-600 dark:text-green-400"
            )}
          >
            {isPositive ? "+" : ""}
            {formatCurrency(v, true)}
          </span>
        )
      },
    },
    {
      accessorKey: "variancePercent",
      header: "Variance %",
      meta: { filterVariant: "range", filterLabel: "Variance %" },
      accessorFn: (row) =>
        row.variancePercent == null ? undefined : Number(row.variancePercent),
      sortUndefined: "last",
      cell: ({ row }) => {
        const reason = row.original.priceDiscrepancyReason
        if (reason) {
          return (
            <span
              className="text-xs font-medium text-muted-foreground"
              title={SAVINGS_SUPPRESSED_DETAIL[reason]}
            >
              {SAVINGS_SUPPRESSED_SHORT[reason]}
            </span>
          )
        }
        const v = row.original.variancePercent
        if (v == null) return <span className="text-muted-foreground">--</span>
        const isPositive = v > 0
        return (
          <Badge
            variant="outline"
            className={cn(
              "font-mono",
              isPositive
                ? "border-red-200 text-red-700 dark:border-red-800 dark:text-red-400"
                : "border-green-200 text-green-700 dark:border-green-800 dark:text-green-400"
            )}
          >
            {isPositive ? "+" : ""}
            {formatPercent(v)}
          </Badge>
        )
      },
    },
    {
      id: "_type",
      header: "Type",
      meta: { filterVariant: "select", filterLabel: "Type" },
      accessorFn: discrepancyTypeFilterValue,
      cell: ({ row }) => getTypeBadge(row.original._type),
    },
    {
      id: "_band",
      header: "Severity",
      meta: { filterVariant: "select", filterLabel: "Severity" },
      accessorFn: varianceBandFilterValue,
      cell: ({ row }) => bandBadge(row.original._band),
    },
    {
      id: "actions",
      header: "Reference",
      meta: { filterVariant: "none" },
      cell: ({ row }) =>
        row.original.invoiceId ? (
          <Button asChild size="sm" variant="ghost">
            <Link href={`/dashboard/invoice-validation/${row.original.invoiceId}`}>
              <ExternalLink className="h-3.5 w-3.5 mr-1.5" />
              Invoice
            </Link>
          </Button>
        ) : row.original.invoiceNumber ? (
          <span className="text-xs text-muted-foreground">
            PO #{row.original.invoiceNumber}
          </span>
        ) : (
          <span className="text-muted-foreground">—</span>
        ),
    },
  ]
}

interface PriceDiscrepancyTableProps {
  discrepancies: PriceDiscrepancy[]
  facilityId?: string
}

export function PriceDiscrepancyTable({
  discrepancies,
  facilityId = "current",
}: PriceDiscrepancyTableProps) {
  const [searchQuery, setSearchQuery] = useState("")
  const [typeFilter, setTypeFilter] = useState<DiscrepancyTypeFilter>("all")

  const { data: summary, isLoading: summaryLoading } = useQuery({
    queryKey: queryKeys.reports.priceDiscrepancySummary(facilityId),
    queryFn: () => getPriceDiscrepancySummary(facilityId),
  })

  const enriched = useMemo(
    () =>
      discrepancies.map((d) => ({
        ...d,
        _type: classifyDiscrepancy(d),
        _varianceDollar: lineVarianceDollar(d),
        _band: getVarianceBand(d),
      })),
    [discrepancies]
  )

  const heldLoaded = enriched.filter((d) => d.priceDiscrepancyReason != null).length
  const sampleNotice = buildDiscrepancySampleNotice({
    pricedLoaded: enriched.length - heldLoaded,
    pricedTotal: summary?.pricedDiscrepancies,
    pricedCap: summary?.rowCap,
    heldLoaded,
    heldTotal: summary?.heldForReview,
    heldCap: summary?.heldRowCap,
  })

  const filtered = useMemo(() => {
    let result = enriched

    if (typeFilter !== "all") {
      result = result.filter((d) => d._type === typeFilter)
    }

    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase()
      result = result.filter(
        (d) =>
          d.itemDescription.toLowerCase().includes(q) ||
          d.vendorName.toLowerCase().includes(q) ||
          d.invoiceNumber.toLowerCase().includes(q) ||
          d.vendorItemNo?.toLowerCase().includes(q)
      )
    }

    return result
  }, [enriched, typeFilter, searchQuery])

  const columns = useMemo(() => buildColumns(), [])

  return (
    <div className="space-y-6">
      <SummaryCards summary={summary} isLoading={summaryLoading} />

      {sampleNotice && (
        <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-200">
          <FileWarning className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{sampleNotice}</span>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input
            placeholder="Search items, vendors, invoices..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="pl-9"
          />
        </div>

        <Select
          value={typeFilter}
          onValueChange={(v) => setTypeFilter(v as DiscrepancyTypeFilter)}
        >
          <SelectTrigger className="w-[180px]">
            <FileWarning className="mr-2 h-4 w-4" />
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {DISCREPANCY_TYPE_OPTIONS.map((opt) => (
              <SelectItem key={opt.value} value={opt.value}>
                {opt.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        <div className="ml-auto text-sm text-muted-foreground">
          {formatNumber(filtered.length)} of {formatNumber(enriched.length)}{" "}
          loaded rows
        </div>
      </div>

      <DataTable
        columns={columns}
        data={filtered}
        pagination
        pageSize={20}
        enableColumnFilters
      />
    </div>
  )
}
