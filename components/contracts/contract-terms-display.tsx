"use client"

import type { ContractTerm, ContractTier } from "@/lib/generated/prisma/client"
import {
  formatCurrency,
  formatCalendarDate,
  formatPercent,
  formatNumber,
} from "@/lib/formatting"
import { formatRebateMethodLabel } from "@/lib/contracts/rebate-method-label"
import {
  formatTierRebateLabel,
  formatTierDollarAnnotation,
} from "@/lib/contracts/tier-rebate-label"
import { toDisplayRebateValue } from "@/lib/contracts/rebate-value-normalize"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion"
import { Badge } from "@/components/ui/badge"
import { Progress } from "@/components/ui/progress"
import { DefinitionTooltip } from "@/components/shared/definition-tooltip"
import {
  calculateTierProgress,
  tierProgressEngineTiers,
} from "@/lib/contracts/tier-progress"
import type { TierLike, RebateMethodName } from "@/lib/rebates/calculate"
import {
  pickThresholdMetric,
  computeTierBarProgress,
} from "@/lib/contracts/tier-metric"
import { termTierBasis, type TermTierState } from "@/lib/contracts/term-tier-basis"
import {
  formatThresholdGap,
  formatThresholdMetric,
  thresholdMetricNote,
  thresholdMetricUnit,
  thresholdNoteSentence,
} from "@/lib/contracts/threshold-metric-display"

type ContractTermWithTiers = ContractTerm & { tiers: ContractTier[] }

interface ContractTermsDisplayProps {
  terms: ContractTermWithTiers[]
  currentSpend?: number
  termScopedSpend?: Record<string, number>
  termPaidShare?: Record<string, number>
  termTierState?: Record<string, TermTierState>
  showProjections?: boolean
  currentMarketShare?: number | null
  complianceRate?: number | null
}

export function TierProgressCard({
  term,
  currentSpend,
  currentMarketShare,
  complianceRate,
  paidShare = 1,
  showProjections = true,
}: {
  term: ContractTermWithTiers
  currentSpend: number
  currentMarketShare?: number | null
  complianceRate?: number | null
  paidShare?: number
  showProjections?: boolean
}) {
  if (term.tiers.length === 0) return null

  const tiersForEngine: TierLike[] = tierProgressEngineTiers(term.tiers)
  const method = (term.rebateMethod ?? "cumulative") as RebateMethodName

  const metric = pickThresholdMetric(term.termType, {
    currentSpend,
    currentMarketShare: currentMarketShare ?? null,
    complianceRate: complianceRate ?? null,
    currentVolume: null,
  })

  const progress = calculateTierProgress(metric, tiersForEngine, method)

  if (!progress.currentTier) return null

  const currentLabel =
    progress.currentTier.tierName ??
    `Tier ${progress.currentTier.tierNumber}`
  const nextLabel = progress.nextTier
    ? progress.nextTier.tierName ?? `Tier ${progress.nextTier.tierNumber}`
    : null
  const nextSourceTier = progress.nextTier
    ? term.tiers.find((t) => t.tierNumber === progress.nextTier!.tierNumber)
    : undefined
  const payableAdditional =
    nextSourceTier?.rebateType === "fixed_rebate"
      ? progress.projectedAdditionalRebate
      : progress.projectedAdditionalRebate * Math.min(1, Math.max(0, paidShare))

  const sourceTier = term.tiers.find(
    (t) => t.tierNumber === progress.currentTier!.tierNumber,
  )
  const rebateDisplay = sourceTier
    ? formatTierRebateLabel(sourceTier.rebateType, Number(sourceTier.rebateValue))
    : formatPercent(
        toDisplayRebateValue("percent_of_spend", progress.currentTier.rebateValue),
      )

  const sortedTiers = [...tiersForEngine].sort(
    (a, b) => Number(a.spendMin) - Number(b.spendMin),
  )
  const baselineSpend = Number(sortedTiers[0].spendMin)
  const unit = thresholdMetricUnit(term.termType)
  const thresholdNote = thresholdMetricNote(
    term.termType,
    sortedTiers.map((t) => Number(t.spendMin)),
  )
  const pastBaseline = metric >= baselineSpend
  const baselinePercent =
    baselineSpend > 0
      ? Math.min(100, Math.max(0, (metric / baselineSpend) * 100))
      : 100

  return (
    <div className="space-y-2 rounded-md border bg-muted/30 p-3">
      <div className="flex items-baseline justify-between text-sm">
        <span className="font-medium">
          Current: {currentLabel} · {rebateDisplay}
        </span>
        {thresholdNote ? null : !pastBaseline ? (
          <span className="text-xs text-muted-foreground">
            {formatThresholdGap(unit, baselineSpend - metric)} to baseline
          </span>
        ) : nextLabel ? (
          <span className="text-xs text-muted-foreground">
            Past baseline · {formatThresholdGap(unit, progress.amountToNextTier)} to {nextLabel}
          </span>
        ) : (
          <span className="text-xs text-muted-foreground">Top tier achieved</span>
        )}
      </div>
      {thresholdNote ? (
        <div className="text-xs text-muted-foreground">
          {thresholdNoteSentence(thresholdNote)}
        </div>
      ) : (
        <Progress
          value={pastBaseline ? progress.progressPercent : baselinePercent}
          className="h-2"
        />
      )}
      {thresholdNote ? null : !pastBaseline ? (
        <div className="text-xs text-muted-foreground">
          {Math.round(baselinePercent)}% to baseline · no rebate earned until{" "}
          {formatThresholdMetric(unit, baselineSpend)}
        </div>
      ) : (
        showProjections && progress.nextTier && payableAdditional > 0 && (
          <div className="text-xs text-muted-foreground">
            Projected additional rebate at {nextLabel}:{" "}
            <span className="font-medium text-foreground">
              {formatCurrency(payableAdditional)}
            </span>
          </div>
        )
      )}
    </div>
  )
}

function TierDisplay({
  tier,
  currentSpend,
  currentMarketShare,
  currentTierNumber,
  isTopTier,
  rebateMethod = "cumulative",
  termIsScoped = false,
  isVolumeTerm = false,
  isMarketShareTerm = false,
}: {
  tier: ContractTier
  currentSpend?: number
  currentMarketShare?: number
  currentTierNumber?: number
  isTopTier?: boolean
  rebateMethod?: "cumulative" | "marginal"
  isVolumeTerm?: boolean
  isMarketShareTerm?: boolean
  termIsScoped?: boolean
}) {
  const rebateLabel = formatTierRebateLabel(
    tier.rebateType,
    Number(tier.rebateValue),
  )

  const spendMin = Number(tier.spendMin)
  const spendMax = tier.spendMax ? Number(tier.spendMax) : null

  const msMin =
    tier.marketShareMin != null ? Number(tier.marketShareMin) : spendMin
  const msMax =
    tier.marketShareMax != null ? Number(tier.marketShareMax) : spendMax

  const progress = isMarketShareTerm
    ? computeTierBarProgress({
        metric: currentMarketShare ?? 0,
        thresholdMin: msMin,
        thresholdMax: msMax,
      })
    : computeTierBarProgress({
        metric: currentSpend ?? 0,
        thresholdMin: spendMin,
        thresholdMax: spendMax,
      })

  const annotation =
    termIsScoped
      ? tier.rebateType !== "percent_of_spend"
        ? formatTierDollarAnnotation(
            {
              tierNumber: tier.tierNumber,
              spendMin: Number(tier.spendMin),
              spendMax: tier.spendMax ? Number(tier.spendMax) : null,
              rebateType: tier.rebateType,
              rebateValue: Number(tier.rebateValue),
            },
            0,
            -1,
            false,
            rebateMethod,
          )
        : null
      : currentSpend !== undefined && currentTierNumber !== undefined
      ? formatTierDollarAnnotation(
          {
            tierNumber: tier.tierNumber,
            spendMin: Number(tier.spendMin),
            spendMax: tier.spendMax ? Number(tier.spendMax) : null,
            rebateType: tier.rebateType,
            rebateValue: Number(tier.rebateValue),
          },
          currentSpend,
          currentTierNumber,
          Boolean(isTopTier && tier.tierNumber === currentTierNumber),
          rebateMethod,
        )
      : tier.rebateType !== "percent_of_spend"
        ? formatTierDollarAnnotation(
            {
              tierNumber: tier.tierNumber,
              spendMin: Number(tier.spendMin),
              spendMax: tier.spendMax ? Number(tier.spendMax) : null,
              rebateType: tier.rebateType,
              rebateValue: Number(tier.rebateValue),
            },
            0,
            -1,
            false,
            rebateMethod,
          )
        : null

  return (
    <div className="flex items-center gap-4 rounded-md border p-3">
      <Badge variant="outline" className="shrink-0">
        Tier {tier.tierNumber}
      </Badge>
      <div className="flex-1 space-y-1">
        <div className="flex justify-between text-sm">
          <span className="text-muted-foreground">
            {isVolumeTerm
              ? (() => {
                  const vMin =
                    tier.volumeMin != null
                      ? Number(tier.volumeMin)
                      : Number(tier.spendMin)
                  const vMax =
                    tier.volumeMax != null
                      ? Number(tier.volumeMax)
                      : tier.spendMax
                        ? Number(tier.spendMax)
                        : null
                  return vMax === null
                    ? `${formatNumber(vMin)}+ units`
                    : `${formatNumber(vMin)} – ${formatNumber(vMax)} units`
                })()
              : isMarketShareTerm
              ?
                msMax === null
                ? `${msMin.toFixed(1)}%+ market share`
                : `${msMin.toFixed(1)}% – ${msMax.toFixed(1)}% market share`
              : (
                <>
                  {formatCurrency(Number(tier.spendMin))}
                  {tier.spendMax ? ` - ${formatCurrency(Number(tier.spendMax))}` : "+"}
                </>
              )}
          </span>
          <span className="font-medium">{rebateLabel}</span>
        </div>
        {annotation && (
          <div className="text-xs text-muted-foreground" data-testid="tier-dollar-annotation">
            {annotation}
          </div>
        )}
        <Progress value={progress} className="h-1.5" />
      </div>
    </div>
  )
}

function ScopeChipRow({ label, values }: { label: string; values: string[] }) {
  const MAX_VISIBLE = 8
  const visible = values.slice(0, MAX_VISIBLE)
  const remaining = values.length - visible.length
  return (
    <div className="flex flex-wrap items-baseline gap-1.5">
      <span className="text-muted-foreground">{label}:</span>
      {visible.map((v) => (
        <Badge key={v} variant="outline" className="text-[10px] font-normal">
          {v}
        </Badge>
      ))}
      {remaining > 0 && (
        <span className="text-muted-foreground">+{remaining} more</span>
      )}
    </div>
  )
}

export function ContractTermsDisplay({ terms, currentSpend, termScopedSpend, termPaidShare, termTierState, showProjections = true, currentMarketShare, complianceRate }: ContractTermsDisplayProps) {
  if (terms.length === 0) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Terms & Tiers</CardTitle>
        </CardHeader>
        <CardContent>
          <p className="text-sm text-muted-foreground">No terms defined</p>
        </CardContent>
      </Card>
    )
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Terms & Tiers</CardTitle>
      </CardHeader>
      <CardContent>
        <Accordion
          type="multiple"
          defaultValue={terms.map((t) => t.id)}
        >
          {terms.map((term) => (
            <AccordionItem key={term.id} value={term.id}>
              <AccordionTrigger>
                <div className="flex items-center gap-2">
                  <span className="font-medium">{term.termName}</span>
                  <DefinitionTooltip term={term.termType}>
                    <Badge variant="secondary" className="capitalize">
                      {term.termType.replace(/_/g, " ")}
                    </Badge>
                  </DefinitionTooltip>
                  <Badge
                    variant={term.rebateMethod === "marginal" ? "default" : "outline"}
                    className="text-xs"
                  >
                    {formatRebateMethodLabel(term.rebateMethod)}
                  </Badge>
                  <span className="text-xs text-muted-foreground">
                    {formatCalendarDate(term.effectiveStart)} -{" "}
                    {formatCalendarDate(term.effectiveEnd)}
                  </span>
                </div>
              </AccordionTrigger>
              <AccordionContent>
                <div className="space-y-3 pt-2">
                  {(term.termType === "volume_rebate" ||
                    term.termType === "rebate_per_use" ||
                    term.termType === "capitated_pricing_rebate") &&
                    (!term.cptCodes || term.cptCodes.length === 0) &&
                    term.volumeType !== "purchase_order" && (
                      <div className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-700 dark:text-amber-300">
                        <p className="font-semibold">
                          No CPT codes configured — volume is counted from
                          COG line-item quantity instead.
                        </p>
                        <p className="mt-1">
                          Without CPT codes, {term.termType.replace(/_/g, " ")}{" "}
                          terms sum the quantity on this contract&apos;s
                          vendor COG records within the term&apos;s scope.
                          To count procedure occurrences from Case Costing
                          instead, edit the contract and add CPT codes to
                          this term, then click <em>Recompute Earned
                          Rebates</em> on the Transactions tab.
                        </p>
                      </div>
                    )}
                  {term.termType === "carve_out" && (
                    <div className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-700 dark:text-amber-300">
                      <p className="font-semibold">
                        Carve-out engine reads per-line rates from pricing.
                      </p>
                      <p className="mt-1">
                        For each carved-out SKU, the engine applies the
                        <code className="mx-1">carveOutPercent</code>
                        column on the contract&apos;s pricing rows. If
                        your uploaded pricing file lacks that column,
                        edit each pricing row to set the percent — then
                        click <em>Recompute Earned Rebates</em>. The toast
                        will name carve-out terms that still have no
                        per-line rates configured.
                      </p>
                    </div>
                  )}
                  <div className="grid gap-x-4 gap-y-2 text-sm sm:grid-cols-3">
                    <div>
                      <DefinitionTooltip term="baseline_type">
                        <span className="text-muted-foreground">Baseline</span>
                      </DefinitionTooltip>
                      <span className="text-muted-foreground">: </span>
                      <span className="capitalize">
                        {term.baselineType.replace("_", " ")}
                      </span>
                    </div>
                    <div>
                      <DefinitionTooltip term="evaluation_period">
                        <span className="text-muted-foreground">Evaluation</span>
                      </DefinitionTooltip>
                      <span className="text-muted-foreground">: </span>
                      <span className="capitalize">
                        {term.evaluationPeriod}
                      </span>
                    </div>
                    <div>
                      <span className="text-muted-foreground">Scope: </span>
                      <span className="capitalize">
                        {term.appliesTo.replace("_", " ")}
                      </span>
                    </div>
                    {term.spendBaseline && (
                      <div>
                        <span className="text-muted-foreground">
                          Spend Baseline:{" "}
                        </span>
                        {formatCurrency(Number(term.spendBaseline))}
                      </div>
                    )}
                    {term.volumeBaseline != null && (
                      <div>
                        <span className="text-muted-foreground">
                          Volume Baseline:{" "}
                        </span>
                        {formatNumber(term.volumeBaseline)} units
                      </div>
                    )}
                    {term.termType === "volume_rebate" && term.volumeType && (
                      <div>
                        <span className="text-muted-foreground">
                          Volume Counted By:{" "}
                        </span>
                        <span className="capitalize">
                          {term.volumeType.replace(/_/g, " ")}
                        </span>
                      </div>
                    )}
                  </div>
                  {((term.categories?.length ?? 0) > 0 ||
                    (term.referenceNumbers?.length ?? 0) > 0 ||
                    (term.cptCodes?.length ?? 0) > 0) && (
                    <div className="space-y-1.5 rounded-md border bg-muted/30 p-2.5 text-xs">
                      {term.categories.length > 0 && (
                        <ScopeChipRow
                          label="Categories"
                          values={term.categories}
                        />
                      )}
                      {term.referenceNumbers.length > 0 && (
                        <ScopeChipRow
                          label="REF Numbers"
                          values={term.referenceNumbers}
                        />
                      )}
                      {term.cptCodes.length > 0 && (
                        <ScopeChipRow
                          label="CPT Codes"
                          values={term.cptCodes}
                        />
                      )}
                    </div>
                  )}
                  {(() => {
                    const effectiveSpend =
                      termScopedSpend?.[term.id] !== undefined
                        ? termScopedSpend[term.id]
                        : currentSpend
                    const usingScopedSpend = termScopedSpend?.[term.id] !== undefined
                    if (effectiveSpend === undefined || term.tiers.length === 0) {
                      return null
                    }
                    const {
                      tierSpend: tierBasisSpend,
                      currentTierNumber,
                      growthBaselineApplied,
                    } = termTierBasis({
                      term,
                      effectiveSpend,
                      tierState: termTierState?.[term.id],
                      currentMarketShare,
                      complianceRate,
                    })
                    if (term.termType === "carve_out") {
                      return null
                    }
                    return (
                      <>
                        <TierProgressCard
                          term={term}
                          currentSpend={tierBasisSpend}
                          currentMarketShare={currentMarketShare}
                          complianceRate={complianceRate}
                          paidShare={termPaidShare?.[term.id] ?? 1}
                          showProjections={showProjections}
                        />
                        {usingScopedSpend && (
                          <p className="text-[11px] italic text-muted-foreground">
                            Spend from the contract&apos;s vendors in the current{" "}
                            {term.evaluationPeriod.replace(/_/g, " ")} evaluation
                            period{term.appliesTo !== "all_products" ? ", scoped to this term's categories" : ""}
                            {growthBaselineApplied > 0
                              ? `, less the ${formatCurrency(growthBaselineApplied)} growth baseline`
                              : ""}
                            .
                          </p>
                        )}
                        {(() => {
                          const sorted = [...term.tiers].sort(
                            (a, b) => Number(a.spendMin) - Number(b.spendMin),
                          )
                          const topTierNumber = sorted[sorted.length - 1].tierNumber
                          const isTopTierReached =
                            currentTierNumber > 0 &&
                            currentTierNumber === topTierNumber
                          return (
                            <div className="space-y-2">
                              {term.tiers.map((tier) => (
                                <TierDisplay
                                  key={tier.id}
                                  tier={tier}
                                  currentSpend={tierBasisSpend}
                                  currentMarketShare={currentMarketShare ?? undefined}
                                  currentTierNumber={currentTierNumber}
                                  isTopTier={isTopTierReached}
                                  rebateMethod={(term.rebateMethod ?? "cumulative") as "cumulative" | "marginal"}
                                  termIsScoped={false}
                                  isVolumeTerm={term.termType === "volume_rebate"}
                                  isMarketShareTerm={term.termType === "market_share"}
                                />
                              ))}
                            </div>
                          )
                        })()}
                      </>
                    )
                  })()}
                </div>
              </AccordionContent>
            </AccordionItem>
          ))}
        </Accordion>
      </CardContent>
    </Card>
  )
}
