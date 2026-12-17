"use client"

import { keyedBy } from "@/lib/utils/keyed-list"
import { useState } from "react"
import { useQuery } from "@tanstack/react-query"
import Link from "next/link"
import { ChevronLeft, FileWarning } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Skeleton } from "@/components/ui/skeleton"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { queryKeys } from "@/lib/query-keys"
import { formatNumber } from "@/lib/formatting"
import { evaluatePurchaseCompliance } from "@/lib/actions/analytics/purchase-compliance"
import { parseComplianceWindow } from "@/lib/contracts/compliance-window"

const TODAY_ISO = () => new Date().toISOString().slice(0, 10)
const NINETY_DAYS_AGO_ISO = () => {
  const d = new Date()
  d.setDate(d.getDate() - 90)
  return d.toISOString().slice(0, 10)
}

const AUDIT_SAMPLE_LIMIT = 500

export function buildAuditSampleNotice(input: {
  shown: number
  totalPurchases: number
  sampleLimit: number | null | undefined
  sampleTruncated: boolean
  scanTruncated: boolean
}): string | null {
  const { shown, totalPurchases, scanTruncated } = input
  const hidden = totalPurchases - shown
  if (!input.sampleTruncated && hidden <= 0) return null

  const reportedCap =
    typeof input.sampleLimit === "number" && Number.isFinite(input.sampleLimit)
      ? input.sampleLimit
      : shown
  const cap = Math.min(reportedCap, shown)

  const scope = scanTruncated ? "purchases scanned" : "purchases in this window"
  const missing = scanTruncated
    ? "the oldest purchases scanned are the ones missing"
    : "the oldest purchases in the range are the ones missing"
  const ordering =
    hidden > 0
      ? ` and ordered newest-first, so ${missing}`
      : ` and ordered newest-first`
  const totalsClaim = scanTruncated
    ? `The compliance rate and the Critical / Warning / By Type counts above ` +
      `are computed over all ${formatNumber(totalPurchases)} scanned — which ` +
      `is itself only part of this window, see the warning above.`
    : `The compliance rate and the Critical / Warning / By Type counts above ` +
      `are computed over all ${formatNumber(totalPurchases)}.`

  return (
    `Showing the ${formatNumber(shown)} most recent of ` +
    `${formatNumber(totalPurchases)} ${scope} — the audit ` +
    `table is capped at ${formatNumber(cap)} rows${ordering}. ` +
    totalsClaim
  )
}

export function buildScanCeilingNotice(input: {
  scanTruncated: boolean
  scanned: number
}): string | null {
  if (!input.scanTruncated) return null
  return (
    `This window holds more purchases than a single audit pass will scan. ` +
    `Every figure on this page — the compliance rate included — covers only ` +
    `the ${formatNumber(input.scanned)} most recent purchases scanned, not ` +
    `the whole window. Narrow the date range to audit the rest.`
  )
}

export function buildComplianceRateSubtitle(input: {
  compliantPurchases: number
  totalPurchases: number
  scanTruncated: boolean
}): string {
  const pair = `${formatNumber(input.compliantPurchases)} of ${formatNumber(
    input.totalPurchases,
  )} purchases`
  return input.scanTruncated
    ? `${pair} scanned — partial window`
    : `${pair} in this window`
}

export function buildViolationScopeLabel(scanTruncated: boolean): string {
  return scanTruncated
    ? "violations · purchases scanned (partial)"
    : "violations · all purchases in this window"
}

const VIOLATION_TYPE_LABEL: Record<string, string> = {
  OFF_CONTRACT_VENDOR: "Vendor not on contract",
  OUT_OF_PERIOD: "Outside contract scope",
  UNAPPROVED_ITEM: "Item not on contract",
  PRICE_VARIANCE: "Paid above contract price",
  UOM_REVIEW: "Needs review: unit of measure differs",
}

export function violationTypeLabel(type: string): string {
  return VIOLATION_TYPE_LABEL[type] ?? type.replace(/_/g, " ").toLowerCase()
}

export function needsReviewLabel(byType: Record<string, number>): string | null {
  const count = byType.UOM_REVIEW ?? 0
  if (count <= 0) return null
  return `${count.toLocaleString()} need review (unit of measure differs); counted as not compliant`
}

export function formatComplianceRate(pct: number | null): string {
  return pct === null ? "—" : `${pct.toFixed(1)}%`
}

function severityBadge(s: "ACCEPTABLE" | "WARNING" | "CRITICAL") {
  if (s === "CRITICAL") return <Badge variant="destructive">Critical</Badge>
  if (s === "WARNING") return <Badge variant="secondary">Warning</Badge>
  return <Badge variant="default">OK</Badge>
}

export function ComplianceReportClient({ facilityId }: { facilityId: string }) {
  const [from, setFrom] = useState<string>(NINETY_DAYS_AGO_ISO())
  const [to, setTo] = useState<string>(TODAY_ISO())

  const range = parseComplianceWindow(from, to)
  const clientWindowError = range.ok ? null : range.error

  const { data: result, isLoading, isFetching } = useQuery({
    queryKey: queryKeys.analytics.purchaseCompliance(facilityId, { from, to }),
    enabled: range.ok,
    queryFn: () =>
      evaluatePurchaseCompliance({
        fromDate: from,
        toDate: to,
        limit: AUDIT_SAMPLE_LIMIT,
      }),
    staleTime: 5 * 60_000,
    gcTime: 30 * 60_000,
  })
  const data = result?.ok ? result : null
  const windowError = clientWindowError ?? (result && !result.ok ? result.error : null)

  const sampleNotice = data
    ? buildAuditSampleNotice({
        shown: data.audits.length,
        totalPurchases: data.totalPurchases,
        sampleLimit: data.auditSampleLimit,
        sampleTruncated: data.auditSampleTruncated,
        scanTruncated: data.scanTruncated,
      })
    : null
  const scanNotice = data
    ? buildScanCeilingNotice({
        scanTruncated: data.scanTruncated,
        scanned: data.totalPurchases,
      })
    : null

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
        <div className="flex items-center gap-4">
          <Link href="/dashboard/reports">
            <Button variant="ghost" size="sm">
              <ChevronLeft className="mr-1 h-4 w-4" />
              Reports
            </Button>
          </Link>
          <div>
            <h1 className="text-2xl font-bold tracking-tight">
              Per-Purchase Compliance Audit
            </h1>
            <p className="text-sm text-muted-foreground">
              Off-contract vendors, out-of-period purchases, unapproved items,
              and significant price variance.
            </p>
          </div>
        </div>
        <div className="flex items-end gap-3">
          <div className="grid gap-1">
            <Label className="text-xs" htmlFor="from">
              From
            </Label>
            <Input
              id="from"
              type="date"
              value={from}
              onChange={(e) => setFrom(e.target.value)}
              className="w-40"
            />
          </div>
          <div className="grid gap-1">
            <Label className="text-xs" htmlFor="to">
              To
            </Label>
            <Input
              id="to"
              type="date"
              value={to}
              onChange={(e) => setTo(e.target.value)}
              className="w-40"
            />
          </div>
        </div>
      </div>

      {windowError ? (
        <p
          role="alert"
          className="rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive"
        >
          {windowError}
        </p>
      ) : null}

      {windowError ? null : isLoading || !data ? (
        <Skeleton className="h-32 w-full" />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Card>
            <CardHeader>
              <CardTitle className="text-sm font-medium">
                Compliance Rate
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="text-3xl font-bold">
                {formatComplianceRate(data.complianceRatePct)}
              </div>
              <p className="text-xs text-muted-foreground">
                {buildComplianceRateSubtitle({
                  compliantPurchases: data.compliantPurchases,
                  totalPurchases: data.totalPurchases,
                  scanTruncated: data.scanTruncated,
                })}
              </p>
              {needsReviewLabel(data.byType) ? (
                <p className="text-xs text-amber-700 dark:text-amber-400">
                  {needsReviewLabel(data.byType)}
                </p>
              ) : null}
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle className="text-sm font-medium">Critical</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="text-3xl font-bold text-destructive">
                {formatNumber(data.criticalCount)}
              </div>
              <p className="text-xs text-muted-foreground">
                {buildViolationScopeLabel(data.scanTruncated)}
              </p>
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle className="text-sm font-medium">Warnings</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="text-3xl font-bold">
                {formatNumber(data.warningCount)}
              </div>
              <p className="text-xs text-muted-foreground">
                {buildViolationScopeLabel(data.scanTruncated)}
              </p>
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle className="text-sm font-medium">By Type</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="space-y-1 text-xs">
                {Object.entries(data.byType).map(([t, n]) => (
                  <div key={t} className="flex justify-between">
                    <span className="text-muted-foreground">
                      {violationTypeLabel(t)}
                    </span>
                    <span className="tabular-nums">{formatNumber(n)}</span>
                  </div>
                ))}
                {Object.keys(data.byType).length === 0 ? (
                  <span className="text-muted-foreground">No violations</span>
                ) : null}
              </div>
              <p className="mt-2 text-xs text-muted-foreground">
                {buildViolationScopeLabel(data.scanTruncated)}
              </p>
            </CardContent>
          </Card>
        </div>
      )}

      {scanNotice && (
        <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-800 dark:border-red-900 dark:bg-red-950 dark:text-red-200">
          <FileWarning className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{scanNotice}</span>
        </div>
      )}

      <Card>
        <CardHeader>
          <CardTitle>
            Audit Detail{" "}
            {isFetching ? (
              <span className="ml-2 text-xs text-muted-foreground">
                refreshing…
              </span>
            ) : null}
          </CardTitle>
          {sampleNotice && (
            <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-200">
              <FileWarning className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{sampleNotice}</span>
            </div>
          )}
        </CardHeader>
        <CardContent>
          {windowError ? (
            <p className="py-12 text-center text-sm text-muted-foreground">
              Fix the date range to see the audit.
            </p>
          ) : isLoading || !data ? (
            <Skeleton className="h-64 w-full" />
          ) : data.totalPurchases === 0 ? (
            <p className="py-12 text-center text-sm text-muted-foreground">
              No purchases in the selected window.
            </p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Date</TableHead>
                  <TableHead>Vendor</TableHead>
                  <TableHead>Item</TableHead>
                  <TableHead className="text-right">Unit $</TableHead>
                  <TableHead className="text-right">Qty</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Violations</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.audits.map((a) => (
                  <TableRow key={a.cogId}>
                    <TableCell className="tabular-nums text-xs">
                      {a.transactionDate.slice(0, 10)}
                    </TableCell>
                    <TableCell>{a.vendorName ?? "—"}</TableCell>
                    <TableCell className="tabular-nums text-xs">
                      {a.vendorItemNo ?? "—"}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      ${a.unitCost.toFixed(2)}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {a.quantity}
                    </TableCell>
                    <TableCell>
                      {a.isCompliant ? (
                        <Badge variant="default">OK</Badge>
                      ) : (
                        <Badge variant="destructive">Violation</Badge>
                      )}
                    </TableCell>
                    <TableCell>
                      {a.violations.length === 0 ? (
                        <span className="text-xs text-muted-foreground">—</span>
                      ) : (
                        <div className="flex flex-col gap-1">
                          {keyedBy(a.violations, (v) => `${v.severity}-${v.message}`).map(({ key, item: v }) => (
                            <div
                              key={key}
                              className="flex items-center gap-2 text-xs"
                            >
                              {severityBadge(v.severity)}
                              <span>{v.message}</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
