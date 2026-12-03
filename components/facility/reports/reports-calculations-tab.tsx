"use client"

import { keyedBy } from "@/lib/utils/keyed-list"
import { useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { Check, Copy } from "lucide-react"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import {
  formatCalendarDate,
  formatCurrency,
  formatDateRange,
  formatNumber,
} from "@/lib/formatting"
import { contractTypeLabel } from "@/lib/reports/labels"
import { AUDIT_LINE_DISPLAY_CAP } from "@/lib/reports/audit-trail"
import { getRebateCalculationAudit } from "@/lib/actions/reports/audit-trail"
import { StatCard } from "@/components/shared/stats/stat-card"
import { queryKeys } from "@/lib/query-keys"
import { TierProgressProjectionCard } from "@/components/shared/reports/tier-progress-projection-card"
import type { ReportsContract } from "./reports-types"

export interface ReportsCalculationsTabProps {
  contracts: ReportsContract[]
  selectedContract: ReportsContract | null
  onSelectContract: (contractId: string) => void
}

export function ReportsCalculationsTab({
  contracts,
  selectedContract,
  onSelectContract,
}: ReportsCalculationsTabProps) {
  if (!selectedContract) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Calculation Audit</CardTitle>
          <CardDescription>
            Select a contract to view the full rebate calculation audit
            trail.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Select onValueChange={onSelectContract}>
            <SelectTrigger className="w-full max-w-md">
              <SelectValue placeholder="Choose a contract..." />
            </SelectTrigger>
            <SelectContent>
              {contracts.map((c) => (
                <SelectItem key={c.id} value={c.id}>
                  {c.name} · {c.vendorName}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </CardContent>
      </Card>
    )
  }

  return (
    <CalculationsForContract
      contractId={selectedContract.id}
      onClear={() => onSelectContract("all")}
    />
  )
}

function CalculationsForContract({
  contractId,
  onClear,
}: {
  contractId: string
  onClear: () => void
}) {
  const { data, isLoading } = useQuery({
    queryKey: queryKeys.reports.audit(contractId),
    queryFn: () => getRebateCalculationAudit(contractId),
  })

  const progress = data?.openPeriod ?? null

  if (isLoading || !data) {
    return <Skeleton className="h-[600px] rounded-xl" />
  }

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <div className="flex items-start justify-between">
            <div>
              <CardTitle>{data.contract.name}</CardTitle>
              <CardDescription>
                {data.contract.vendor} · {contractTypeLabel(data.contract.type)}
              </CardDescription>
            </div>
            <div className="flex items-center gap-2">
              <Badge variant="outline">
                {formatCalendarDate(data.contract.effectiveDate)} –{" "}
                {formatCalendarDate(data.contract.expirationDate)}
              </Badge>
              <Button size="sm" variant="ghost" onClick={onClear}>
                Change
              </Button>
            </div>
          </div>
        </CardHeader>
      </Card>

      <Card>
        <CardHeader>
          <div className="flex items-center justify-between">
            <CardTitle>Tier Structure</CardTitle>
            <TooltipProvider>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Badge variant="outline">How tiers work</Badge>
                </TooltipTrigger>
                <TooltipContent>{data.tierDefinition}</TooltipContent>
              </Tooltip>
            </TooltipProvider>
          </div>
        </CardHeader>
        <CardContent>
          {data.tiers.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No tiers configured.
            </p>
          ) : (
            <div className="overflow-x-auto rounded-lg border">
              <table className="w-full text-sm">
                <thead className="bg-muted/50">
                  <tr>
                    <th className="px-4 py-3 text-left font-medium">Tier</th>
                    <th className="px-4 py-3 text-right font-medium">
                      Min Spend
                    </th>
                    <th className="px-4 py-3 text-right font-medium">
                      Max Spend
                    </th>
                    <th className="px-4 py-3 text-right font-medium">Rate</th>
                    <th className="px-4 py-3 text-center font-medium">
                      Current
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {data.tiers.map((t) => (
                    <tr key={t.name} className="border-t">
                      <td className="px-4 py-3 font-medium">{t.name}</td>
                      <td className="px-4 py-3 text-right">
                        {formatCurrency(t.minSpend)}
                      </td>
                      <td className="px-4 py-3 text-right">
                        {t.maxSpend === null
                          ? "—"
                          : formatCurrency(t.maxSpend)}
                      </td>
                      <td className="px-4 py-3 text-right">
                        {formatRate(t.rebateRate, data.rateUnit)}
                      </td>
                      <td className="px-4 py-3 text-center">
                        {t.name === data.currentTier ? (
                          <Check className="inline h-4 w-4 text-primary" />
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Rebate Calculation</CardTitle>
          <CardDescription>
            {data.window
              ? `Open evaluation period ${formatDateRange(data.window.start, data.window.end)}`
              : "No evaluation period is open for this contract."}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="grid gap-3 md:grid-cols-4">
            <Stat
              label="Qualifying spend this period"
              value={formatCurrency(data.calc.totalEligibleSpend)}
            />
            <Stat label="Current tier" value={data.currentTier} />
            <Stat
              label="Payable so far this period"
              value={formatCurrency(data.calc.grossRebate)}
            />
            <Stat
              label="Earned to date (ledger)"
              value={formatCurrency(data.ledger.earnedToDate)}
              accent="text-green-600 dark:text-green-400"
            />
          </div>

          {data.calc.adjustments.length > 0 && (
            <div className="rounded-lg border p-3 text-sm">
              <p className="mb-2 font-medium">Adjustments</p>
              <ul className="space-y-1">
                {keyedBy(data.calc.adjustments, (a) => `${a.description}-${a.amount}`).map(({ key, item: a }) => (
                  <li
                    key={key}
                    className="flex justify-between text-muted-foreground"
                  >
                    <span>{a.description}</span>
                    <span
                      className={
                        a.amount >= 0
                          ? "text-green-600 dark:text-green-400"
                          : "text-red-600 dark:text-red-400"
                      }
                    >
                      {a.amount >= 0 ? "+" : ""}
                      {formatCurrency(a.amount)}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <FormulaBlock
            label="Formula"
            text={data.calc.formula}
          />
          <FormulaBlock
            label="Detailed"
            text={data.calc.detailedFormula}
          />
        </CardContent>
      </Card>

      {progress ? <TierProgressProjectionCard progress={progress} /> : null}

      <Card>
        <CardHeader>
          <div className="flex items-center justify-between">
            <CardTitle>Matched Purchases</CardTitle>
            <Badge variant="outline">
              {formatNumber(data.lineCounts.included)}
            </Badge>
          </div>
        </CardHeader>
        <CardContent>
          {data.inclusions.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No matched purchases in this period.
            </p>
          ) : (
            <div className="overflow-x-auto rounded-lg border">
              <table className="w-full text-sm">
                <thead className="bg-muted/50">
                  <tr>
                    <th className="px-4 py-3 text-left font-medium">PO or item</th>
                    <th className="px-4 py-3 text-left font-medium">Date</th>
                    <th className="px-4 py-3 text-right font-medium">Amount</th>
                  </tr>
                </thead>
                <tbody>
                  {keyedBy(data.inclusions, (p) => p.poNumber).map(({ key, item: p }) => (
                    <tr key={key} className="border-t">
                      <td className="px-4 py-3">{p.poNumber}</td>
                      <td className="px-4 py-3">{formatCalendarDate(p.date)}</td>
                      <td className="px-4 py-3 text-right">
                        {formatCurrency(p.amount)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <div className="flex items-center justify-between">
            <CardTitle>Excluded Purchases</CardTitle>
            <Badge variant="outline">
              {formatNumber(data.lineCounts.excluded)}
            </Badge>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          {data.calc.exclusions.length > 0 && (
            <div className="overflow-x-auto rounded-lg border">
              <table className="w-full text-sm">
                <thead className="bg-muted/50">
                  <tr>
                    <th className="px-4 py-3 text-left font-medium">Category</th>
                    <th className="px-4 py-3 text-left font-medium">Reason</th>
                    <th className="px-4 py-3 text-right font-medium">
                      Total Value
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {data.calc.exclusions.map((ex) => (
                    <tr key={ex.category} className="border-t">
                      <td className="px-4 py-3">
                        {EXCLUSION_LABEL[ex.category]}
                      </td>
                      <td className="px-4 py-3 text-muted-foreground">
                        {ex.description}
                      </td>
                      <td className="px-4 py-3 text-right">
                        {formatCurrency(ex.amount)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {data.excludedPOs.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No excluded purchases in this period.
            </p>
          ) : (
            <div className="overflow-x-auto rounded-lg border">
              <table className="w-full text-sm">
                <thead className="bg-muted/50">
                  <tr>
                    <th className="px-4 py-3 text-left font-medium">PO or item</th>
                    <th className="px-4 py-3 text-left font-medium">Date</th>
                    <th className="px-4 py-3 text-right font-medium">Amount</th>
                    <th className="px-4 py-3 text-left font-medium">Reason</th>
                  </tr>
                </thead>
                <tbody>
                  {keyedBy(data.excludedPOs, (p) => p.poNumber).map(({ key, item: p }) => (
                    <tr key={key} className="border-t">
                      <td className="px-4 py-3">{p.poNumber}</td>
                      <td className="px-4 py-3">{formatCalendarDate(p.date)}</td>
                      <td className="px-4 py-3 text-right">
                        {formatCurrency(p.amount)}
                      </td>
                      <td className="px-4 py-3 text-muted-foreground">
                        {p.reason}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      <LineCapNote counts={data.lineCounts} />

      <Card>
        <CardHeader>
          <div className="flex items-center justify-between">
            <CardTitle>Rebate Ledger</CardTitle>
            <Badge variant="outline">{data.ledger.rows.length}</Badge>
          </div>
          <CardDescription>
            Earned {formatCurrency(data.ledger.earnedToDate)} · collected{" "}
            {formatCurrency(data.ledger.collectedToDate)} · outstanding{" "}
            {formatCurrency(data.ledger.outstanding)}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {data.ledger.rows.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No rebates recorded for this contract yet.
            </p>
          ) : (
            <div className="overflow-x-auto rounded-lg border">
              <table className="w-full text-sm">
                <thead className="bg-muted/50">
                  <tr>
                    <th className="px-4 py-3 text-left font-medium">Period</th>
                    <th className="px-4 py-3 text-left font-medium">Source</th>
                    <th className="px-4 py-3 text-right font-medium">Earned</th>
                    <th className="px-4 py-3 text-right font-medium">Collected</th>
                    <th className="px-4 py-3 text-left font-medium">Collected on</th>
                  </tr>
                </thead>
                <tbody>
                  {data.ledger.rows.map((r) => (
                    <tr key={r.id} className="border-t">
                      <td className="px-4 py-3">
                        {formatDateRange(r.periodStart, r.periodEnd)}
                        {r.closed ? null : (
                          <Badge variant="outline" className="ml-2 text-[10px]">
                            Open period
                          </Badge>
                        )}
                      </td>
                      <td className="px-4 py-3">{r.source}</td>
                      <td className="px-4 py-3 text-right">
                        {formatCurrency(r.earned)}
                      </td>
                      <td className="px-4 py-3 text-right">
                        {formatCurrency(r.collected)}
                      </td>
                      <td className="px-4 py-3">
                        {r.collectionDate ? formatCalendarDate(r.collectionDate) : "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  )
}

const EXCLUSION_LABEL: Record<
  "off_contract" | "out_of_scope" | "excluded_item" | "carve_out",
  string
> = {
  off_contract: "Off contract",
  out_of_scope: "Out of scope",
  excluded_item: "Not matched yet",
  carve_out: "Carve-out",
}

function formatRate(rate: number, unit: "percent" | "dollars"): string {
  if (unit === "dollars") return formatCurrency(rate, true)
  return `${Number(rate.toFixed(4))}%`
}

function LineCapNote({
  counts,
}: {
  counts: { included: number; excluded: number }
}) {
  if (
    counts.included <= AUDIT_LINE_DISPLAY_CAP &&
    counts.excluded <= AUDIT_LINE_DISPLAY_CAP
  ) {
    return null
  }
  return (
    <p className="text-xs text-muted-foreground">
      Showing the {AUDIT_LINE_DISPLAY_CAP} most recent lines in each list.
      Totals include every line.
    </p>
  )
}

function Stat(props: { label: string; value: string; accent?: string }) {
  return <StatCard variant="muted" {...props} />
}

function FormulaBlock({ label, text }: { label: string; text: string }) {
  const [copied, setCopied] = useState(false)

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch {
    }
  }

  return (
    <div className="rounded-lg border bg-muted/20 p-3">
      <div className="mb-1 flex items-center justify-between">
        <span className="text-xs font-medium text-muted-foreground">
          {label}
        </span>
        <Button
          size="sm"
          variant="ghost"
          className="h-7 px-2"
          onClick={handleCopy}
        >
          {copied ? (
            <Check className="h-3.5 w-3.5" />
          ) : (
            <Copy className="h-3.5 w-3.5" />
          )}
        </Button>
      </div>
      <code className="block whitespace-pre-wrap break-all font-mono text-xs">
        {text}
      </code>
    </div>
  )
}
