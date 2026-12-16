"use client"

import { clientErrorMessage } from "@/lib/action-result"
import { keyedStrings, placeholderKeys } from "@/lib/utils/keyed-list"
import { ChevronDown, Loader2, RefreshCw, Lightbulb, X } from "lucide-react"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import { Skeleton } from "@/components/ui/skeleton"
import { RebateInsightCard } from "./rebate-insight-card"
import type { RebateInsight } from "@/lib/ai/rebate-optimizer-schemas"
import { AI_COMMENTARY_LABEL } from "@/lib/ai/commentary-figures"
import { MutateOnly } from "@/components/shared/auth/can"

export interface RebateInsightFlag {
  id: string
  insightId: string
  title: string
  summary: string
}

export interface RebateInsightsData {
  insights: RebateInsight[]
  observations?: string[]
  generatedAt: number | string | Date
}

export interface AiInsightsPanelProps {
  open: boolean
  onOpenChange: (next: boolean) => void
  insightsEnabled: boolean
  insightsData: RebateInsightsData | null
  insightsLoading: boolean
  insightsError: unknown
  regeneratePending: boolean
  flags: RebateInsightFlag[]
  flaggedInsightIds: Set<string>
  flagPending: boolean
  clearPending: boolean
  onGenerate: () => void
  onRegenerate: () => void
  onFlag: (insight: RebateInsight) => void
  onClearFlag: (id: string) => void
}

export function AiInsightsPanel({
  open,
  onOpenChange,
  insightsEnabled,
  insightsData,
  insightsLoading,
  insightsError,
  regeneratePending,
  flags,
  flaggedInsightIds,
  flagPending,
  clearPending,
  onGenerate,
  onRegenerate,
  onFlag,
  onClearFlag,
}: AiInsightsPanelProps) {
  return (
    <Card>
      <Collapsible open={open} onOpenChange={onOpenChange}>
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between gap-3">
            <CollapsibleTrigger asChild>
              <button
                type="button"
                className="flex flex-1 items-center gap-2 text-left"
              >
                <Lightbulb className="h-5 w-5 text-primary" />
                <div>
                  <CardTitle className="text-base">
                    Smart Recommendations ({AI_COMMENTARY_LABEL})
                    {flags.length > 0 && (
                      <Badge variant="secondary" className="ml-2">
                        {flags.length} flagged
                      </Badge>
                    )}
                  </CardTitle>
                  <CardDescription className="mt-0.5">
                    AI commentary on the computed opportunities. It cites only
                    figures the optimizer computes — roughly 10 seconds to generate.
                  </CardDescription>
                </div>
                <ChevronDown
                  className={`ml-auto h-4 w-4 text-muted-foreground transition-transform ${
                    open ? "rotate-180" : ""
                  }`}
                />
              </button>
            </CollapsibleTrigger>
            {open && insightsData && (
              <Button
                variant="outline"
                size="sm"
                onClick={onRegenerate}
                disabled={insightsLoading}
                className="gap-1"
              >
                {regeneratePending ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="h-3.5 w-3.5" />
                )}
                Regenerate
              </Button>
            )}
          </div>
        </CardHeader>
        <CollapsibleContent>
          <CardContent className="space-y-4">
            {!insightsEnabled && !insightsData && (
              <div className="flex flex-col items-start gap-3 rounded-md border border-dashed p-6 text-center sm:flex-row sm:items-center sm:justify-between sm:text-left">
                <div className="flex items-center gap-3">
                  <Lightbulb className="h-6 w-6 text-primary" />
                  <div>
                    <p className="text-sm font-medium">
                      Generate AI Smart Recommendations
                    </p>
                    <p className="text-xs text-muted-foreground">
                      Portfolio-level insights with citations back to each
                      contract. Cached for 15 minutes.
                    </p>
                  </div>
                </div>
                <Button onClick={onGenerate} className="gap-1">
                  <Lightbulb className="h-4 w-4" />
                  Generate Smart Recommendations
                </Button>
              </div>
            )}

            {insightsLoading && (
              <div className="space-y-3">
                {placeholderKeys(3).map((k) => (
                  <Skeleton key={k} className="h-[120px] rounded-xl" />
                ))}
              </div>
            )}

            {!insightsLoading && insightsError ? (
              <Alert variant="destructive">
                <AlertTitle>Could not generate recommendations</AlertTitle>
                <AlertDescription>
                  {clientErrorMessage(insightsError, "Unknown error")}
                </AlertDescription>
              </Alert>
            ) : null}

            {!insightsLoading &&
              !insightsError &&
              insightsData &&
              insightsData.insights.length === 0 && (
                <div className="space-y-2 text-sm text-muted-foreground">
                  <p>No actionable recommendations right now.</p>
                  <p>
                    Smart Recommendations currently analyzes spend-based
                    contracts only (spend_rebate, growth_rebate, po_rebate,
                    carve_out). Contracts with market_share, volume_rebate, or
                    compliance_rebate terms are not yet included.
                  </p>
                  <p>
                    More recommendations will surface once you have additional
                    tier-gap spend-based contracts or recent spend activity.
                  </p>
                </div>
              )}

            {!insightsLoading &&
              insightsData &&
              insightsData.insights.length > 0 && (
                <div className="space-y-3">
                  {insightsData.insights.map((insight) => (
                    <RebateInsightCard
                      key={insight.id}
                      insight={insight}
                      onFlag={onFlag}
                      isFlagging={flagPending}
                      isFlagged={flaggedInsightIds.has(insight.id)}
                    />
                  ))}
                  {insightsData.observations &&
                    insightsData.observations.length > 0 && (
                      <div className="rounded-md bg-muted/50 p-3 text-xs text-muted-foreground">
                        <p className="font-medium">Observations</p>
                        <ul className="mt-1 list-disc space-y-0.5 pl-4">
                          {keyedStrings(insightsData.observations).map(({ key, item: obs }) => (
                            <li key={key}>{obs}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                  <p className="pt-1 text-[10px] text-muted-foreground">
                    Generated{" "}
                    {new Date(insightsData.generatedAt).toLocaleString()}
                  </p>
                </div>
              )}

            {flags.length > 0 && (
              <div className="rounded-md border bg-muted/30 p-3">
                <div className="mb-2 flex items-center justify-between">
                  <p className="text-sm font-medium">Flagged follow-ups</p>
                  <Badge variant="secondary">{flags.length}</Badge>
                </div>
                <ul className="space-y-2">
                  {flags.map((flag) => (
                    <li
                      key={flag.id}
                      className="flex items-start justify-between gap-2 rounded border bg-background p-2 text-xs"
                    >
                      <div className="min-w-0">
                        <p className="truncate font-medium">{flag.title}</p>
                        <p className="truncate text-muted-foreground">
                          {flag.summary}
                        </p>
                      </div>
                      <MutateOnly>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-6 w-6 shrink-0"
                          onClick={() => onClearFlag(flag.id)}
                          disabled={clearPending}
                        >
                          <X className="h-3 w-3" />
                        </Button>
                      </MutateOnly>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </CardContent>
        </CollapsibleContent>
      </Collapsible>
    </Card>
  )
}
