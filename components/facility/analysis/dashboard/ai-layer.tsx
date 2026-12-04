"use client"

import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Progress } from "@/components/ui/progress"
import { Sparkles, Target } from "lucide-react"

import { usdCompact } from "@/components/facility/analysis/dashboard/format"
import {
  CONVERSION_TARGETS_LABEL,
  OPPORTUNITY_SCORE_NEEDS_MEASURED_REVENUE,
} from "@/components/facility/analysis/dashboard/model"
import { formatPercent } from "@/lib/formatting"

import type { FacilityOpportunityScore } from "@/lib/financial-analysis/facility-opportunity-score"
import type { ConversionTargetsResult } from "@/lib/financial-analysis/conversion-targets"

export function OpportunityScoreCard({
  score,
}: {
  score: FacilityOpportunityScore | null
}) {
  if (!score) {
    return (
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Sparkles className="h-4 w-4 text-primary" />
            Opportunity Score
          </CardTitle>
        </CardHeader>
        <CardContent>
          <p className="text-sm text-muted-foreground">
            {OPPORTUNITY_SCORE_NEEDS_MEASURED_REVENUE} Switch revenue to
            Actuals or enter your average reimbursement per case above.
          </p>
        </CardContent>
      </Card>
    )
  }
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <Sparkles className="h-4 w-4 text-primary" />
          Opportunity Score
        </CardTitle>
        <p className="text-sm text-muted-foreground">
          Modeled score from the EBITDA and margin impact above, against the
          stated targets, and your vendor concentration. Not a rank against
          other contracts.
        </p>
      </CardHeader>
      <CardContent className="space-y-5">
        <div className="flex items-end gap-3">
          <span className="text-5xl font-bold tabular-nums leading-none">
            {score.overall}
          </span>
          <span className="pb-1 text-lg font-medium text-muted-foreground">
            / 100
          </span>
          <Badge variant="secondary" className="mb-1 ml-auto">
            Modeled score
          </Badge>
        </div>

        <ul className="space-y-3">
          {score.components.map((c) => (
            <li key={c.key} className="space-y-1.5">
              <div className="flex items-center justify-between gap-2 text-sm">
                <span className="flex items-center gap-2 font-medium">
                  {c.label}
                  <Badge variant="outline" className="text-[10px]">
                    {formatWeight(c.weight)}%
                  </Badge>
                  {c.target ? (
                    <span className="text-xs font-normal text-muted-foreground">
                      target {c.target}
                    </span>
                  ) : null}
                </span>
                <span className="tabular-nums text-muted-foreground">
                  +{c.weightedContribution.toFixed(1)} pts
                </span>
              </div>
              <Progress value={c.score} className="h-2" />
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  )
}

export function ConversionTargetsCard({
  result,
}: {
  result: ConversionTargetsResult
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <Target className="h-4 w-4 text-primary" />
          Conversion Targets
        </CardTitle>
        <p className="text-sm text-muted-foreground">
          {CONVERSION_TARGETS_LABEL}
        </p>
      </CardHeader>
      <CardContent className="space-y-4">
        {result.headline ? (
          <div className="rounded-md border border-primary/30 bg-primary/5 p-3 text-sm font-medium">
            {result.headline}
          </div>
        ) : null}

        {result.targets.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No categorized spend to allocate savings to.
          </p>
        ) : (
          <div className="overflow-hidden rounded-md border">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b bg-muted/40 text-left text-xs text-muted-foreground">
                  <th className="px-3 py-2 font-medium">Category</th>
                  <th className="px-3 py-2 text-right font-medium">Savings</th>
                  <th className="px-3 py-2 text-right font-medium">
                    % of Benefit
                  </th>
                  <th className="px-3 py-2 text-right font-medium">
                    Quantity Share
                  </th>
                </tr>
              </thead>
              <tbody>
                {result.targets.map((t) => (
                  <tr key={t.category} className="border-b last:border-0">
                    <td className="px-3 py-2">
                      <span className="font-medium">{t.category}</span>
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">
                      {usdCompact(t.savingsOpportunity)}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums text-muted-foreground">
                      {formatPercent(t.pctOfTotalBenefit * 100)}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums text-muted-foreground">
                      {formatPercent(t.volumeSharePct * 100)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {result.unallocatedBenefit > 0 ? (
          <p className="text-xs text-muted-foreground">
            {usdCompact(result.unallocatedBenefit)} of the modeled saving falls on
            uncategorized spend and is not recommended as a target.
          </p>
        ) : null}
      </CardContent>
    </Card>
  )
}

function formatWeight(weight: number): string {
  return String(Math.round(weight * 10) / 10)
}
