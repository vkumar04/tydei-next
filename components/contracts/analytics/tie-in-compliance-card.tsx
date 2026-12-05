"use client"

import { useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Progress } from "@/components/ui/progress"
import { Skeleton } from "@/components/ui/skeleton"
import { Info } from "lucide-react"
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { getTieInCompliance } from "@/lib/actions/analytics/tie-in-compliance"
import { queryKeys } from "@/lib/query-keys"
import { toneSublabelClass } from "@/lib/ui/tone-colors"
import { formatDateRange } from "@/lib/formatting"
import { keyedBy } from "@/lib/utils/keyed-list"
import { bundleMinimumMetPctLabel } from "@/lib/contracts/bundle-labels"

export const TIE_IN_COMPLIANCE_BASIS_NOTE: Record<"facility" | "vendor", string> = {
  facility:
    "Member spend is the contract-tagged purchases in each term's open evaluation period, measured against the annual minimum prorated to that period's length. Projected rebate is the open-period payable on all spend in the terms' scope, the same figure as the rebate optimizer; it is not the earned ledger. Earned to date lives in the contract header (\u201cRebates Earned\u201d).",
  vendor:
    "Member spend is the contract-tagged purchases in each term's open evaluation period, measured against the annual minimum prorated to that period's length. Projected rebate is the open-period payable on contract-tagged purchases; it is not the earned ledger. Earned to date lives in the contract header (\u201cRebate Earned\u201d).",
}

const fmtUsd = (n: number) =>
  `$${Math.round(n).toLocaleString("en-US")}`

export function TieInComplianceCard({
  contractId,
  initialData,
  portal,
}: {
  contractId: string
  portal: "facility" | "vendor"
  initialData?: Awaited<ReturnType<typeof getTieInCompliance>>
}) {
  const [mode, setMode] =
    useState<"all_or_nothing" | "proportional">("all_or_nothing")

  const { data, isLoading } = useQuery({
    queryKey: queryKeys.contracts.tieInCompliance(contractId, mode),
    queryFn: () => getTieInCompliance(contractId, mode),
    initialData: mode === "all_or_nothing" ? initialData : undefined,
    staleTime: 5 * 60_000,
    gcTime: 30 * 60_000,
  })

  return (
    <Card>
      <CardHeader>
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-2">
            <CardTitle>Tie-In Bundle Compliance</CardTitle>
            <TooltipProvider>
              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    className="text-muted-foreground hover:text-foreground"
                    aria-label="What does the compliance mode mean?"
                  >
                    <Info className="h-4 w-4" />
                  </button>
                </TooltipTrigger>
                <TooltipContent className="max-w-sm space-y-2 text-sm">
                  <p>
                    <strong>All-or-Nothing:</strong> rebate applies only when
                    every member of the tie-in bundle hits its commitment. Miss
                    one and the whole rebate is forfeit.
                  </p>
                  <p>
                    <strong>Proportional:</strong> each member earns its own
                    share of the rebate independently — partial compliance
                    earns partial rebate.
                  </p>
                </TooltipContent>
              </Tooltip>
            </TooltipProvider>
          </div>
          <Select
            value={mode}
            onValueChange={(v) =>
              setMode(v as "all_or_nothing" | "proportional")
            }
          >
            <SelectTrigger className="w-44">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all_or_nothing">All-or-Nothing</SelectItem>
              <SelectItem value="proportional">Proportional</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </CardHeader>
      <CardContent>
        {isLoading || !data ? (
          <Skeleton className="h-48 w-full" />
        ) : (
          <div className="space-y-6">
            <div className="grid gap-4 sm:grid-cols-3">
              {mode === "all_or_nothing" ? (
                <Stat
                  label="Status"
                  value={
                    data.members.length === 0
                      ? "No members"
                      : data.compliant
                        ? "Compliant"
                        : "Not compliant"
                  }
                  tone={
                    data.members.length === 0
                      ? undefined
                      : data.compliant
                        ? "positive"
                        : "negative"
                  }
                />
              ) : (
                <Stat
                  label="Overall compliance"
                  value={`${(data.overallCompliance * 100).toFixed(1)}%`}
                />
              )}
              <Stat
                label="Members at commitment"
                value={`${data.membersMet} of ${data.members.length}`}
              />
              <Stat
                label="Projected rebate (open period)"
                value={fmtUsd(data.projectedRebate)}
              />
            </div>
            <p className="text-[11px] text-muted-foreground">
              {TIE_IN_COMPLIANCE_BASIS_NOTE[portal]}
            </p>

            <div className="space-y-3">
              <h4 className="text-sm font-semibold text-muted-foreground">
                Members
              </h4>
              {data.members.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  No bundle members configured.
                </p>
              ) : (
                keyedBy(data.members, (m) => m.name).map(({ key, item: m }) => (
                  <div key={key}>
                    <div className="mb-1 flex items-center justify-between text-xs">
                      <span className="font-medium">{m.name}</span>
                      <span className="font-mono text-muted-foreground">
                        {m.periodStart && m.periodEnd
                          ? `${fmtUsd(m.currentSpend)} of ${fmtUsd(m.proratedMinimum)} prorated · ${fmtUsd(m.minimumSpend)} annual (${bundleMinimumMetPctLabel(m.metPct, m.met)}) · ${formatDateRange(m.periodStart, m.periodEnd)}`
                          : `No open evaluation period · ${fmtUsd(m.minimumSpend)} annual minimum`}
                      </span>
                    </div>
                    <Progress value={m.metPct} />
                  </div>
                ))
              )}
            </div>

            <p className="text-xs text-muted-foreground">
              {mode === "all_or_nothing"
                ? "All-or-nothing: the bundle is compliant only when every member reaches its minimum."
                : "Proportional: each member's share of its minimum, capped at 100%, weighted equally."}
            </p>
          </div>
        )}
      </CardContent>
    </Card>
  )
}

function Stat({
  label,
  value,
  tone,
}: {
  label: string
  value: string
  tone?: "positive" | "negative"
}) {
  const valClass = tone ? toneSublabelClass(tone) : ""
  return (
    <div className="space-y-1">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className={`text-2xl font-semibold ${valClass}`}>{value}</p>
    </div>
  )
}
