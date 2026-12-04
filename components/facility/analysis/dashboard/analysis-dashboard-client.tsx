"use client"

import { useCallback, useMemo, useRef, useState } from "react"
import {
  DEFAULT_FACILITY_ASSUMPTIONS,
  type FacilityModelAssumptions,
} from "@/lib/financial-analysis/prospective-impact-model"
import {
  getFacilityAnalysisDataSafe,
  type AnalysisDataScope,
  type FacilityAnalysisData,
} from "@/lib/actions/facility-analysis-data"
import { canonicalizeCategoryName } from "@/lib/contracts/category-canonical"
import { toast } from "sonner"
import type { FacilityInsightSnapshot } from "@/lib/ai/analysis-insight-schemas"
import { useFacilityAnalysisInsights } from "@/hooks/use-analysis-insights"
import {
  buildDashboardModel,
  ebitdaBasisLabel,
  netRevenueBasisLabel,
  type DashboardModel,
  type RevenueBasis,
} from "./model"
import {
  avgReimbursementSliderMax,
  CurrentStateCards,
  FinancialAssumptionsCard,
  type RevenueMode,
} from "./current-state-and-assumptions"
import {
  CategoryAspTable,
  VendorSpendShareTable,
  SupplySpendTable,
  IndividualImpactTable,
} from "./analysis-tables"
import { ProspectiveImpactSection } from "./prospective-impact-section"
import { OpportunityScoreCard, ConversionTargetsCard } from "./ai-layer"
import { GrowthSimulatorCard } from "./growth-simulator-card"
import { AiInsightsPanel } from "./ai-insights-panel"
import { UploadedDataControl } from "./uploaded-data-control"
import {
  AnalysisScopeControl,
  DEFAULT_ANALYSIS_SCOPE,
  describeScopeRange,
  resolveScopeDates,
  type AnalysisScope,
} from "./analysis-scope-control"
import { usdCompact } from "./format"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { AlertTriangle, Download } from "lucide-react"
import Link from "next/link"
import { downloadAnalysisCsv, downloadAnalysisPdf } from "./export-analysis"

export function seedAssumptions(
  data: FacilityAnalysisData,
  sample = false,
): FacilityModelAssumptions {
  if (sample) return { ...DEFAULT_FACILITY_ASSUMPTIONS }
  return {
    ...DEFAULT_FACILITY_ASSUMPTIONS,
    netRevenue: data.netRevenue,
    currentVendorSpend: data.annualizedVendorSpend ?? data.currentVendorSpend,
    annualCaseVolume: data.annualCaseVolume,
  }
}

export function seedRevenue(
  data: FacilityAnalysisData,
  sample = false,
): {
  mode: RevenueMode
  avgReimbursementPerCase: number
  implied: boolean
} {
  const cases = sample
    ? DEFAULT_FACILITY_ASSUMPTIONS.annualCaseVolume
    : data.annualCaseVolume
  const coveredAvg =
    data.avgCoveredCaseReimbursement ??
    (data.reimbursementCoverage.withRate > 0
      ? data.measuredReimbursement / data.reimbursementCoverage.withRate
      : 0)
  const fallbackPerCase = cases > 0 ? data.netRevenue / cases : 0
  const implied = data.revenueIsImplied || coveredAvg <= 0
  return {
    mode: data.revenueIsImplied ? "manual" : "actuals",
    avgReimbursementPerCase: implied ? fallbackPerCase : coveredAvg,
    implied,
  }
}

function buildSnapshot(
  model: DashboardModel,
  revenueIsImplied: boolean,
): FacilityInsightSnapshot {
  const { current, impact } = model.prospective
  return {
    currentVendorSpend: current.vendorSpend,
    netRevenue: current.netRevenue,
    revenueIsImplied,
    ebitda: current.ebitda,
    dcf: current.dcf,
    annualSupplySavings: impact.annualSupplySavings,
    impactToEbitda: impact.impactToEbitda,
    impactToMarginPoints: impact.impactToMarginPoints,
    impactToDistributableCashFlow: impact.impactToDistributableCashFlow,
    opportunityScoreOverall: model.opportunityScore?.overall ?? null,
    opportunityComponents: (model.opportunityScore?.components ?? []).map((c) => ({
      label: c.label,
      weight: c.weight,
      score: c.score,
    })),
    evScenarios: [
      {
        scenario: model.enterpriseValue.scenario,
        multiple: model.enterpriseValue.multiple,
        currentEv: model.enterpriseValue.currentEv,
        futureEv: model.enterpriseValue.futureEv,
        incrementalEv: model.enterpriseValue.incrementalEv,
      },
    ],
    topCategories: model.categoryAsp.slice(0, 6).map((c, i) => ({
      category: c.category,
      spend: c.spend,
      savingsOpportunity: model.categoryImpact[i]?.annualImpact ?? 0,
    })),
    topVendors: model.vendorShare.slice(0, 6).map((v) => ({
      vendor: v.vendor,
      spend: v.spend,
      share: v.share,
    })),
  }
}

export function AnalysisDashboardClient({
  data,
}: {
  data: FacilityAnalysisData
}) {
  const [override, setOverride] = useState<FacilityAnalysisData | null>(null)
  const [overrideFileName, setOverrideFileName] = useState<string | null>(null)

  const [scope, setScope] = useState<AnalysisScope>(DEFAULT_ANALYSIS_SCOPE)
  const [scopeData, setScopeData] = useState<FacilityAnalysisData | null>(null)
  const [scopeLoading, setScopeLoading] = useState(false)
  const [customCategories, setCustomCategories] = useState<string[]>([])
  const scopeRequestSeq = useRef(0)
  const appliedScopeRef = useRef<{
    scope: AnalysisScope
    input: AnalysisDataScope | undefined
  }>({ scope: DEFAULT_ANALYSIS_SCOPE, input: undefined })

  const effectiveData = override ?? scopeData ?? data

  const [sampleMode, setSampleMode] = useState(false)
  const sourceData = override ?? data
  const showEmptyState = !sourceData.hasData && !sampleMode
  const scopeIsEmpty =
    !showEmptyState && !override && scopeData !== null && !scopeData.hasData

  const [assumptions, setAssumptions] = useState<FacilityModelAssumptions>(() =>
    seedAssumptions(data),
  )
  const [revenueMode, setRevenueMode] = useState<RevenueMode>(
    () => seedRevenue(data).mode,
  )
  const [avgReimbursementPerCase, setAvgReimbursementPerCase] = useState<number>(
    () => seedRevenue(data).avgReimbursementPerCase,
  )
  const [savings, setSavings] = useState<number>(
    () => seedAssumptions(data).currentVendorSpend * 0.05,
  )

  const reseedFrom = useCallback(
    (d: FacilityAnalysisData, sample = false) => {
      const seeded = seedAssumptions(d, sample)
      setAssumptions(seeded)
      setSavings(seeded.currentVendorSpend * 0.05)
      const rev = seedRevenue(d, sample)
      setRevenueMode(rev.mode)
      setAvgReimbursementPerCase(rev.avgReimbursementPerCase)
    },
    [],
  )

  const applyScopeData = useCallback((d: FacilityAnalysisData) => {
    const seeded = seedAssumptions(d)
    setAssumptions((prev) => ({
      ...prev,
      netRevenue: seeded.netRevenue,
      currentVendorSpend: seeded.currentVendorSpend,
      annualCaseVolume: seeded.annualCaseVolume,
    }))
    setSavings(seeded.currentVendorSpend * 0.05)
    const rev = seedRevenue(d)
    setRevenueMode(rev.mode)
    setAvgReimbursementPerCase(rev.avgReimbursementPerCase)
  }, [])

  const handleShowSampleModel = useCallback(() => {
    setSampleMode(true)
    reseedFrom(data, true)
  }, [data, reseedFrom])

  const handleScopeChange = useCallback(
    (next: AnalysisScope) => {
      setScope(next)
      const dates = resolveScopeDates(next)
      if (next.preset === "custom" && dates === null) {
        return
      }
      const isDefault = dates === null && next.categories === null
      if (isDefault) {
        scopeRequestSeq.current++
        setScopeLoading(false)
        setScopeData(null)
        applyScopeData(data)
        appliedScopeRef.current = { scope: next, input: undefined }
        return
      }
      const input: AnalysisDataScope = {
        ...dates,
        categories: next.categories ?? undefined,
      }
      const seq = ++scopeRequestSeq.current
      setScopeLoading(true)
      getFacilityAnalysisDataSafe(input)
        .then((res) => {
          if (seq !== scopeRequestSeq.current) return
          if (res.ok) {
            setScopeData(res.data)
            applyScopeData(res.data)
            appliedScopeRef.current = { scope: next, input }
          } else {
            toast.error(`Could not load the selected range: ${res.error}`)
            setScope(appliedScopeRef.current.scope)
          }
        })
        .catch(() => {
          if (seq !== scopeRequestSeq.current) return
          toast.error("Could not load the selected range")
          setScope(appliedScopeRef.current.scope)
        })
        .finally(() => {
          if (seq === scopeRequestSeq.current) setScopeLoading(false)
        })
    },
    [data, applyScopeData],
  )

  const handleAddCategory = useCallback(
    (name: string) => {
      const canonical = canonicalizeCategoryName(name)
      if (!canonical) return
      setCustomCategories((prev) =>
        prev.includes(canonical) ? prev : [...prev, canonical],
      )
      if (scope.categories !== null && !scope.categories.includes(canonical)) {
        handleScopeChange({
          ...scope,
          categories: [...scope.categories, canonical],
        })
      }
    },
    [scope, handleScopeChange],
  )

  const handleApplyUpload = useCallback(
    (d: FacilityAnalysisData, fileName: string) => {
      setOverride(d)
      setOverrideFileName(fileName)
      setSampleMode(false)
      scopeRequestSeq.current++
      setScope(DEFAULT_ANALYSIS_SCOPE)
      setScopeData(null)
      setScopeLoading(false)
      appliedScopeRef.current = { scope: DEFAULT_ANALYSIS_SCOPE, input: undefined }
      reseedFrom(d)
    },
    [reseedFrom],
  )

  const handleResetSource = useCallback(() => {
    setOverride(null)
    setOverrideFileName(null)
    setSampleMode(false)
    scopeRequestSeq.current++
    setScope(DEFAULT_ANALYSIS_SCOPE)
    setScopeData(null)
    setScopeLoading(false)
    appliedScopeRef.current = { scope: DEFAULT_ANALYSIS_SCOPE, input: undefined }
    reseedFrom(data)
  }, [data, reseedFrom])

  const manualNetRevenue = avgReimbursementPerCase * assumptions.annualCaseVolume
  const effectiveNetRevenue =
    revenueMode === "actuals"
      ? effectiveData.measuredReimbursement
      : avgReimbursementPerCase > 0
        ? manualNetRevenue
        : assumptions.netRevenue

  const effectiveAssumptions = useMemo<FacilityModelAssumptions>(
    () => ({ ...assumptions, netRevenue: effectiveNetRevenue }),
    [assumptions, effectiveNetRevenue],
  )

  const dataForModel = useMemo<FacilityAnalysisData>(() => {
    const base = scopeIsEmpty
      ? { ...effectiveData, hasData: true }
      : effectiveData
    if (customCategories.length === 0) return base
    const existing = new Set(base.categories.map((c) => c.category))
    const extras = customCategories
      .filter((name) => !existing.has(name))
      .map((category) => ({
        category,
        spendShare: 0,
        asp: 0,
        volumeShare: 0,
      }))
    if (extras.length === 0) return base
    return { ...base, categories: [...base.categories, ...extras] }
  }, [effectiveData, customCategories, scopeIsEmpty])

  const revenueSeed = seedRevenue(effectiveData, sampleMode)
  const revenueIsImpliedSeed =
    revenueMode === "manual" &&
    revenueSeed.implied &&
    avgReimbursementPerCase === revenueSeed.avgReimbursementPerCase
  const revenueBasis: RevenueBasis =
    revenueMode === "actuals"
      ? "measured"
      : avgReimbursementPerCase > 0
        ? revenueIsImpliedSeed
          ? "implied"
          : "entered"
        : effectiveData.revenueIsImplied
          ? "implied"
          : "measured"

  const model = useMemo(
    () =>
      buildDashboardModel(effectiveAssumptions, savings, dataForModel, {
        revenueBasis,
      }),
    [effectiveAssumptions, savings, dataForModel, revenueBasis],
  )

  const usingDefaultScope = scopeData === null || override !== null
  const windowIsAnnual = Math.abs(effectiveData.windowMonths - 12) < 0.2
  const avgPerMonth = usingDefaultScope
    ? model.prospective.current.vendorSpend / 12
    : effectiveData.avgMonthlySpend
  const spendSublabel = override
    ? undefined
    : usingDefaultScope
      ? `Total annual supply spend · avg ${usdCompact(avgPerMonth)}/mo`
      : windowIsAnnual
        ? `${
            scope.categories === null
              ? "All categories"
              : `${scope.categories.length} selected categories`
          } · avg ${usdCompact(avgPerMonth)}/mo`
        : `Annualized from ${usdCompact(effectiveData.currentVendorSpend)} over ${describeScopeRange(
            scope,
          )} · avg ${usdCompact(avgPerMonth)}/mo`

  const insights = useFacilityAnalysisInsights()

  return (
    <div className="space-y-8 p-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold">Current State Analysis</h1>
          <p className="text-muted-foreground">
            Administrator / CFO view.{" "}
            {override
              ? `Modeled from uploaded file ${overrideFileName}.`
              : sampleMode
                ? "Sample model — illustrative figures, not this facility's data."
                : data.hasData
                  ? "Modeled from your facility's live spend and case data."
                  : "No COG spend data yet."}{" "}
            {!showEmptyState &&
              "Tune any assumption and every figure recalculates instantly."}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <AnalysisScopeControl
            scope={scope}
            onScopeChange={handleScopeChange}
            availableCategories={effectiveData.availableCategories}
            customCategories={customCategories}
            onAddCategory={handleAddCategory}
            disabled={!!override || sampleMode || showEmptyState}
            isLoading={scopeLoading}
          />
          <UploadedDataControl
            activeFileName={overrideFileName}
            onApply={handleApplyUpload}
            onReset={handleResetSource}
          />
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="outline"
                size="sm"
                className="gap-1.5"
                disabled={showEmptyState || sampleMode}
              >
                <Download className="h-4 w-4" />
                Export
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem
                onSelect={() =>
                  void downloadAnalysisPdf(
                    model,
                    effectiveAssumptions,
                    override ? `Uploaded file: ${overrideFileName}` : "Live COG",
                  )
                }
              >
                Export PDF
              </DropdownMenuItem>
              <DropdownMenuItem
                onSelect={() => downloadAnalysisCsv(model, effectiveAssumptions)}
              >
                Export CSV
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      {showEmptyState ? (
        <div className="rounded-lg border border-dashed p-10 text-center">
          <h2 className="text-lg font-semibold">No COG spend data yet</h2>
          <p className="mx-auto mt-2 max-w-xl text-sm text-muted-foreground">
            The Current State model is built from your facility&apos;s supply
            spend. Import COG data or model from a contract / pricing file to
            see your vendor spend, EBITDA and enterprise-value figures.
          </p>
          <div className="mt-6 flex flex-wrap items-center justify-center gap-2">
            <Button asChild size="sm">
              <Link href="/dashboard/cog-data">Import COG data</Link>
            </Button>
            <Button variant="outline" size="sm" onClick={handleShowSampleModel}>
              Show sample model
            </Button>
          </div>
          <p className="mt-4 text-xs text-muted-foreground">
            The sample model is an illustrative mid-size ASC — useful for a
            walkthrough, but none of it is your facility&apos;s data.
          </p>
        </div>
      ) : (
        <>
          {sampleMode && (
            <div className="flex items-start gap-2.5 rounded-lg border border-amber-500/40 bg-amber-500/10 p-4 text-sm">
              <AlertTriangle className="mt-0.5 h-4 w-4 flex-shrink-0 text-amber-600" />
              <div className="space-y-1">
                <p className="font-medium">
                  Sample model — not this facility&apos;s data
                </p>
                <p className="text-muted-foreground">
                  Every figure below is an illustrative default for a mid-size
                  ASC. Import COG data or upload a pricing file to model your own
                  numbers.{" "}
                  <button
                    type="button"
                    className="underline underline-offset-2"
                    onClick={handleResetSource}
                  >
                    Exit sample model
                  </button>
                </p>
              </div>
            </div>
          )}

          {scopeIsEmpty && (
            <div className="flex items-start gap-2.5 rounded-lg border border-amber-500/40 bg-amber-500/10 p-4 text-sm">
              <AlertTriangle className="mt-0.5 h-4 w-4 flex-shrink-0 text-amber-600" />
              <p className="text-muted-foreground">
                No COG spend in the selected window
                {scope.categories !== null ? " and categories" : ""}. Widen the
                date range or category selection to see your data.
              </p>
            </div>
          )}

          <CurrentStateCards
            current={model.prospective.current}
            {...(spendSublabel ? { spendSublabel } : {})}
            netRevenueSublabel={netRevenueBasisLabel(model.revenueBasis)}
            ebitdaSublabel={ebitdaBasisLabel(model.prospective.current.ebitdaMarginPct)}
          />

      <FinancialAssumptionsCard
        assumptions={assumptions}
        onChange={setAssumptions}
        revenue={{
          mode: revenueMode,
          onModeChange: setRevenueMode,
          avgReimbursementPerCase,
          onAvgReimbursementChange: setAvgReimbursementPerCase,
          measuredReimbursement: effectiveData.measuredReimbursement,
          estimate: {
            contractedReimbursement: effectiveData.measuredContractedReimbursement,
            estimatedReimbursement: effectiveData.measuredEstimatedReimbursement,
            estimatedCases: effectiveData.reimbursementCoverage.estimated,
          },
          coverage: effectiveData.reimbursementCoverage,
          annualCaseVolume: assumptions.annualCaseVolume,
          netRevenue: effectiveNetRevenue,
          implied: revenueIsImpliedSeed,
          sliderMax: avgReimbursementSliderMax(
            revenueSeed.avgReimbursementPerCase,
            avgReimbursementPerCase,
          ),
        }}
        margin={model.margin}
      />

      <div className="grid gap-6 lg:grid-cols-2">
        <CategoryAspTable rows={model.categoryAsp} />
        <VendorSpendShareTable rows={model.vendorShare} />
      </div>

      <SupplySpendTable rows={model.supplySpend} />

      <ProspectiveImpactSection
        impact={model.prospective.impact}
        enterpriseValue={model.enterpriseValue}
        currentVendorSpend={assumptions.currentVendorSpend}
        onSavingsChange={setSavings}
      />

      <IndividualImpactTable rows={model.categoryImpact} />

      <div>
        <h2 className="text-xl font-bold">AI Prospective Impact Engine</h2>
        <p className="text-muted-foreground">
          A modeled score from your facility data, savings allocated by spend
          share, and an on-demand AI read of the opportunity and enterprise
          value.
        </p>
      </div>

      <AiInsightsPanel
        insights={insights.data}
        isPending={insights.isPending}
        error={insights.error}
        onGenerate={() =>
          insights.mutate({
            snapshot: buildSnapshot(model, effectiveData.revenueIsImplied),
            scope: appliedScopeRef.current.input,
          })
        }
      />

      <OpportunityScoreCard score={model.opportunityScore} />

      <ConversionTargetsCard result={model.conversionTargets} />

          <GrowthSimulatorCard assumptions={effectiveAssumptions} />
        </>
      )}
    </div>
  )
}
