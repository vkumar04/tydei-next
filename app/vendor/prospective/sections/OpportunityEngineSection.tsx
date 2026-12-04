"use client"

import { keyedStrings } from "@/lib/utils/keyed-list"
import { forwardRef, useImperativeHandle, useMemo, useState } from "react"
import { clamp } from "@/lib/math/clamp"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { Label } from "@/components/ui/label"
import { Input } from "@/components/ui/input"
import { Slider } from "@/components/ui/slider"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  Rocket,
  TrendingUp,
  Boxes,
  MapPin,
  Cpu,
  Sparkles,
  Target,
  Info,
} from "lucide-react"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"

import { Button } from "@/components/ui/button"
import { Loader2, AlertTriangle } from "lucide-react"
import {
  downloadOpportunityCsv,
  downloadOpportunityPdf,
  type OpportunityReportAudience,
} from "./export-opportunity"
import { toast } from "sonner"
import { cn } from "@/lib/utils"
import { useToastMutation } from "@/hooks/use-toast-mutation"
import { queryKeys } from "@/lib/query-keys"
import { updateProposalOpportunity } from "@/lib/actions/prospective"
import { useVendorProposalDetail } from "@/hooks/use-prospective"
import {
  computeOpportunityEngine,
  DEFAULT_OPPORTUNITY_SCENARIO,
  OPPORTUNITY_FIT_CAPTION,
  OPPORTUNITY_FIT_LABEL,
  type OpportunityScenarioInput,
} from "@/lib/prospective-analysis/opportunity-engine"
import {
  defaultSeededInputs,
  explainOpportunityEngine,
  OPPORTUNITY_DATA_SEED_LABEL,
  type OpportunityExplainSources,
  type OpportunityLeverSource,
  type OpportunityOutputExplanation,
} from "@/lib/prospective-analysis/opportunity-explain"
import {
  computeVendorOpportunityScore,
  dimensionShareLabel,
  OPPORTUNITY_SCORE_CAPTION,
  type ScoreDimension,
} from "@/lib/prospective-analysis/vendor-opportunity-score"
import {
  useVendorOpportunityData,
  useVendorOpportunityInsights,
} from "@/hooks/use-analysis-insights"
import { useVendorDivisionsWithMembers } from "@/hooks/use-divisions"
import type { VendorInsightSnapshot } from "@/lib/ai/analysis-insight-schemas"
import { AI_COMMENTARY_LABEL } from "@/lib/ai/commentary-figures"
import { BenchmarkPositionCard } from "@/components/vendor/prospective/benchmark-position-card"

interface FacilityOption {
  id: string
  name: string
}

export interface OppDealConstructRow {
  productName: string
  category?: string
  current: number
  floor: number
  target: number
  ask: number
  annualVolume: number
  rebatePercent: number
}

export interface OppEngineHandoff {
  proposalId: string
  savedProposalId?: string | null
  facilityId: string | null
  priceChangePct: number
  targetSharePct: number | null
  capitalRevenue?: number | null
  facilitySupplySpend?: number | null
  currentRevenue?: number | null
  currentSharePct?: number | null
  constructs?: OppDealConstructRow[]
}

export interface OpportunityEngineExportHandle {
  exportPdf: (audience: OpportunityReportAudience) => Promise<void>
  exportCsv: (audience: OpportunityReportAudience) => void
  saveToProposal: () => boolean
}

interface OpportunityEngineSectionProps {
  vendorId: string
  facilities?: FacilityOption[]
  initialDeal?: OppEngineHandoff | null
  attachedProposalId?: string | null
  lockedFacilityId?: string | null
}

function blendedCurrentAsp(rows: OppDealConstructRow[]): number | null {
  const volume = rows.reduce((s, c) => s + Math.max(0, c.annualVolume), 0)
  const spend = rows.reduce(
    (s, c) => s + Math.max(0, c.current) * Math.max(0, c.annualVolume),
    0,
  )
  return volume > 0 && spend > 0 ? spend / volume : null
}

function usd(n: number): string {
  const sign = n < 0 ? "-" : ""
  const abs = Math.abs(n)
  if (abs >= 1_000_000) return `${sign}$${(abs / 1_000_000).toFixed(1)}M`
  if (abs >= 1_000) return `${sign}$${Math.round(abs / 1_000)}K`
  return `${sign}$${Math.round(abs)}`
}

export const OpportunityEngineSection = forwardRef<
  OpportunityEngineExportHandle,
  OpportunityEngineSectionProps
>(function OpportunityEngineSection(
  {
    vendorId,
    facilities = [],
    initialDeal = null,
    attachedProposalId = null,
    lockedFacilityId = null,
  },
  ref,
) {
  const { data: divisions } = useVendorDivisionsWithMembers(vendorId)
  const divisionOptions = divisions ?? []
  const [division, setDivision] = useState<string>("")
  const [facility, setFacility] = useState<string>("")
  const effectiveDivision =
    division || divisionOptions[0]?.name || "All divisions"
  const [priceChangePctInt, setPriceChangePctInt] = useState(
    Math.round(DEFAULT_OPPORTUNITY_SCENARIO.priceChangePct * 100),
  )
  const [targetSharePctInt, setTargetSharePctInt] = useState(
    Math.round(DEFAULT_OPPORTUNITY_SCENARIO.targetShare * 100),
  )
  const [volumeGrowthPctInt, setVolumeGrowthPctInt] = useState(
    Math.round(DEFAULT_OPPORTUNITY_SCENARIO.expectedVolumeGrowthPct * 100),
  )
  const [dealConstructs, setDealConstructs] = useState<OppDealConstructRow[]>([])
  const [capitalRevenue, setCapitalRevenue] = useState(0)
  const [dealSupplySpend, setDealSupplySpend] = useState<number | null>(null)
  const [dealCurrentRevenue, setDealCurrentRevenue] = useState<number | null>(null)
  const [dealCurrentSharePct, setDealCurrentSharePct] = useState<number | null>(null)
  const [dealCurrentAsp, setDealCurrentAsp] = useState<number | null>(null)
  const saveOpportunity = useToastMutation(updateProposalOpportunity, {
    invalidate: [queryKeys.prospective.all],
    success: "Opportunity saved to the proposal",
    error: "Failed to save the opportunity",
  })

  const [appliedDealId, setAppliedDealId] = useState<string | null>(null)
  if (initialDeal && appliedDealId !== initialDeal.proposalId) {
    setAppliedDealId(initialDeal.proposalId)
    setDealConstructs(initialDeal.constructs ?? [])
    setCapitalRevenue(initialDeal.capitalRevenue ?? 0)
    setDealSupplySpend(initialDeal.facilitySupplySpend ?? null)
    setDealCurrentRevenue(initialDeal.currentRevenue ?? null)
    setDealCurrentSharePct(initialDeal.currentSharePct ?? null)
    setDealCurrentAsp(blendedCurrentAsp(initialDeal.constructs ?? []))
    if (initialDeal.facilityId) {
      const f = facilities.find((x) => x.id === initialDeal.facilityId)
      if (f) setFacility(f.name)
    }
    setPriceChangePctInt(
      clamp(Math.round(initialDeal.priceChangePct * 100), -20, 20),
    )
    if (initialDeal.targetSharePct != null) {
      setTargetSharePctInt(
        clamp(Math.round(initialDeal.targetSharePct), 0, 100),
      )
    }
  }

  const savedProposalId =
    initialDeal?.savedProposalId ?? attachedProposalId ?? null
  const { data: attachedDetail } = useVendorProposalDetail(savedProposalId)
  const [restoredProposalId, setRestoredProposalId] = useState<string | null>(
    null,
  )
  if (
    attachedDetail &&
    restoredProposalId !== attachedDetail.id &&
    appliedDealId === null &&
    !initialDeal
  ) {
    setRestoredProposalId(attachedDetail.id)
    const handoff = attachedDetail.dealHandoff
    if (handoff) {
      setDealConstructs(handoff.constructs)
      setCapitalRevenue(handoff.capitalRevenue ?? 0)
      setDealCurrentRevenue(
        handoff.currentAnnualSpend > 0 ? handoff.currentAnnualSpend : null,
      )
      setDealCurrentAsp(blendedCurrentAsp(handoff.constructs))
    }
    const assumptions = attachedDetail.dealAssumptions
    if (assumptions) {
      setDealCurrentSharePct(assumptions.currentSharePct)
      const spend =
        assumptions.estimatedCategorySpends &&
        assumptions.estimatedCategorySpends.length > 0
          ? assumptions.estimatedCategorySpends.reduce(
              (s, r) => s + (r.spend ?? 0),
              0,
            )
          : (assumptions.estimatedSpend ?? 0)
      setDealSupplySpend(spend > 0 ? spend : null)
    }
    const saved = attachedDetail.opportunityScenario
    if (saved) {
      setPriceChangePctInt(
        clamp(Math.round(saved.priceChangePct * 100), -20, 20),
      )
      setTargetSharePctInt(clamp(Math.round(saved.targetShare * 100), 0, 100))
      setVolumeGrowthPctInt(
        clamp(Math.round(saved.expectedVolumeGrowthPct * 100), -10, 30),
      )
    }
  }

  const lockedFacilityName = lockedFacilityId
    ? facilities.find((x) => x.id === lockedFacilityId)?.name
    : undefined
  if (lockedFacilityName && facility !== lockedFacilityName) {
    setFacility(lockedFacilityName)
  }
  const facilityLocked = Boolean(lockedFacilityId) || Boolean(initialDeal?.facilityId)

  const priceChangePct = priceChangePctInt / 100
  const targetShare = targetSharePctInt / 100
  const expectedVolumeGrowthPct = volumeGrowthPctInt / 100

  const scopedFacilityId =
    facilities.find((f) => f.name === facility.trim())?.id ?? null

  const { data: dbData } = useVendorOpportunityData(
    vendorId,
    scopedFacilityId ?? undefined,
  )
  const aiInsights = useVendorOpportunityInsights()

  const seeds = useMemo(() => {
    const seed = (value: number, source: OpportunityLeverSource) => ({
      value,
      source,
    })
    const addressableSpend =
      dealSupplySpend != null && dealSupplySpend > 0
        ? seed(dealSupplySpend, "deal handoff")
        : dealCurrentRevenue != null &&
            dealCurrentRevenue > 0 &&
            dealCurrentSharePct != null &&
            dealCurrentSharePct > 0
          ? seed(
              dealCurrentRevenue / (Math.min(100, dealCurrentSharePct) / 100),
              "deal handoff",
            )
          : dbData?.hasData && dbData.addressableSpend > 0
            ? seed(dbData.addressableSpend, "your data")
            : dealCurrentRevenue != null && dealCurrentRevenue > 0
              ? seed(dealCurrentRevenue, "deal handoff")
              : seed(DEFAULT_OPPORTUNITY_SCENARIO.addressableSpend, "default")
    const currentShare =
      dealCurrentRevenue != null && addressableSpend.value > 0
        ? seed(
            clamp(dealCurrentRevenue / addressableSpend.value, 0, 1),
            "deal handoff",
          )
        : dealCurrentSharePct != null
          ? seed(clamp(dealCurrentSharePct, 0, 100) / 100, "deal handoff")
          : dbData?.hasData
            ? seed(dbData.currentShare, "your data")
            : seed(DEFAULT_OPPORTUNITY_SCENARIO.currentShare, "default")
    const currentAsp =
      dealCurrentAsp != null && dealCurrentAsp > 0
        ? seed(dealCurrentAsp, "deal handoff")
        : dbData?.hasData && dbData.currentAsp > 0
          ? seed(dbData.currentAsp, "your data")
          : seed(DEFAULT_OPPORTUNITY_SCENARIO.currentAsp, "default")
    return { addressableSpend, currentShare, currentAsp }
  }, [
    dbData,
    dealSupplySpend,
    dealCurrentRevenue,
    dealCurrentSharePct,
    dealCurrentAsp,
  ])

  const scenario = useMemo<OpportunityScenarioInput>(
    () => ({
      ...DEFAULT_OPPORTUNITY_SCENARIO,
      currentAsp: seeds.currentAsp.value,
      addressableSpend: seeds.addressableSpend.value,
      currentShare: seeds.currentShare.value,
      incumbentStrength:
        dbData?.hasData && dbData.topCompetitorSharePct != null
          ? dbData.topCompetitorSharePct
          : DEFAULT_OPPORTUNITY_SCENARIO.incumbentStrength,
      capitalRoboticRevenue: capitalRevenue,
      priceChangePct,
      targetShare,
      expectedVolumeGrowthPct,
    }),
    [seeds, dbData, capitalRevenue, priceChangePct, targetShare, expectedVolumeGrowthPct],
  )

  const engine = useMemo(() => computeOpportunityEngine(scenario), [scenario])

  const explains = useMemo(() => {
    const handoffApplied =
      initialDeal != null && appliedDealId === initialDeal.proposalId
    const priceFromHandoff =
      handoffApplied &&
      priceChangePctInt ===
        clamp(Math.round((initialDeal?.priceChangePct ?? 0) * 100), -20, 20)
    const shareFromHandoff =
      handoffApplied &&
      initialDeal?.targetSharePct != null &&
      targetSharePctInt === clamp(Math.round(initialDeal.targetSharePct), 0, 100)
    const sliderSource = (
      atDefault: boolean,
      fromHandoff: boolean,
    ): OpportunityLeverSource =>
      fromHandoff ? "deal handoff" : atDefault ? "default" : "slider"
    const dataSource = (isReal: boolean): OpportunityLeverSource =>
      isReal ? "your data" : "default"

    const sources: OpportunityExplainSources = {
      priceChangePct: sliderSource(
        priceChangePctInt ===
          Math.round(DEFAULT_OPPORTUNITY_SCENARIO.priceChangePct * 100),
        priceFromHandoff,
      ),
      targetShare: sliderSource(
        targetSharePctInt ===
          Math.round(DEFAULT_OPPORTUNITY_SCENARIO.targetShare * 100),
        shareFromHandoff,
      ),
      expectedVolumeGrowthPct: sliderSource(
        volumeGrowthPctInt ===
          Math.round(
            DEFAULT_OPPORTUNITY_SCENARIO.expectedVolumeGrowthPct * 100,
          ),
        false,
      ),
      currentShare: seeds.currentShare.source,
      incumbentStrength: dataSource(
        dbData?.hasData === true && dbData.topCompetitorSharePct != null,
      ),
      addressableSpend: seeds.addressableSpend.source,
      currentAsp: seeds.currentAsp.source,
    }
    return explainOpportunityEngine(scenario, sources)
  }, [
    scenario,
    seeds,
    dbData,
    initialDeal,
    appliedDealId,
    priceChangePctInt,
    targetSharePctInt,
    volumeGrowthPctInt,
  ])
  const explainFor = (key: OpportunityOutputExplanation["key"]) =>
    explains.filter((e) => e.key === key)

  const missingSeeds = defaultSeededInputs({
    addressableSpend: seeds.addressableSpend.source,
    currentShare: seeds.currentShare.source,
    currentAsp: seeds.currentAsp.source,
  })
  const modelReady = missingSeeds.length === 0

  const score = useMemo(
    () =>
      computeVendorOpportunityScore({
        engine,
        targetShare,
        rebateCostPct: dbData?.hasData ? dbData.rebateCostPct : null,
        shareOfWalletGainPct: Math.max(0, targetShare - scenario.currentShare),
        competitiveDisplacementScore:
          dbData?.hasData && dbData.topCompetitorSharePct != null
            ? Math.round(dbData.topCompetitorSharePct * 100)
            : null,
        multiBuPenetrationScore: dbData?.hasData
          ? Math.round((dbData.contractTypeCount / 6) * 100)
          : null,
        competitiveThreat: dbData?.competitiveThreat ?? null,
        hasCapital: engine.capitalRoboticRevenue > 0,
      }),
    [engine, dbData, targetShare, scenario.currentShare],
  )

  const aiSnapshot: VendorInsightSnapshot = {
    currentAsp: scenario.currentAsp,
    priceChangePct,
    currentShare: scenario.currentShare,
    targetShare,
    expectedVolumeGrowthPct,
    addressableSpend: engine.addressableSpend,
    currentRevenue: engine.currentRevenue,
    targetRevenue: engine.targetRevenue,
    incrementalRevenue: engine.incrementalRevenue,
    netUnitImpact: engine.netUnitImpact,
    territoryRecurringRevenue: engine.territoryRecurringRevenue,
    capitalRoboticRevenue: engine.capitalRoboticRevenue,
    opportunityFit: engine.fitBand,
    opportunityScoreOverall: score.overall,
    competitiveThreat: score.fit.competitiveThreat,
  }
  const notReadyMessage = `Not enough data to model this opportunity yet: ${missingSeeds
    .map((k) => OPPORTUNITY_DATA_SEED_LABEL[k])
    .join(", ")} would come from built-in defaults.`

  const scenarioMeta = {
    division: effectiveDivision,
    facility: facility.trim() || "Unspecified facility",
    priceChangePct,
    targetShare,
    expectedVolumeGrowthPct,
  }
  useImperativeHandle(ref, () => ({
    exportPdf: async (audience: OpportunityReportAudience) => {
      if (audience === "internal" && !modelReady) {
        toast.error(notReadyMessage)
        return
      }
      await downloadOpportunityPdf(
        engine,
        score,
        scenarioMeta,
        dealConstructs,
        audience,
      )
    },
    exportCsv: (audience: OpportunityReportAudience) => {
      if (audience === "internal" && !modelReady) {
        toast.error(notReadyMessage)
        return
      }
      downloadOpportunityCsv(
        engine,
        score,
        scenarioMeta,
        dealConstructs,
        audience,
      )
    },
    saveToProposal: () => {
      if (!modelReady) {
        toast.error(notReadyMessage)
        return true
      }
      if (!savedProposalId || saveOpportunity.isPending) return false
      saveOpportunity.mutate({
        proposalId: savedProposalId,
        scenario: {
          division: effectiveDivision,
          facility: facility.trim() || "Unspecified facility",
          priceChangePct,
          targetShare,
          expectedVolumeGrowthPct,
          fitBand: engine.fitBand,
          incrementalRevenue: engine.incrementalRevenue,
          currentRevenue: engine.currentRevenue,
          targetRevenue: engine.targetRevenue,
          opportunityScore: score.overall,
          savedAt: new Date().toISOString(),
        },
      })
      return true
    },
  }))

  const ai = aiInsights.data
  const fitColor =
    engine.fitBand === "high"
      ? "text-emerald-600"
      : engine.fitBand === "medium"
        ? "text-amber-600"
        : "text-muted-foreground"

  return (
    <div className="space-y-4">
      <div className="space-y-1">
        <h2 className="flex items-center gap-2 text-lg font-semibold">
          <Rocket className="h-5 w-5 text-primary" />
          Opportunity Engine
        </h2>
        <p className="max-w-3xl text-sm text-muted-foreground">
          Score a prospective deal by ASP impact, category growth (in dollars
          and market share), and net unit impact. Capital / robotic revenue is
          separated because it does not carry recurring service that hits the
          territory number.
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Deal Scenario</CardTitle>
          <CardDescription>
            Model the levers — vendor, price vs current ASP, target share, and
            expected category growth.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-6">
          <div className="grid gap-6 md:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="oe-division">Division</Label>
              <Select value={effectiveDivision} onValueChange={setDivision}>
                <SelectTrigger id="oe-division">
                  <SelectValue placeholder="Select a division" />
                </SelectTrigger>
                <SelectContent>
                  {divisionOptions.length === 0 ? (
                    <SelectItem value="All divisions">All divisions</SelectItem>
                  ) : (
                    divisionOptions.map((d) => (
                      <SelectItem key={d.id} value={d.name}>
                        {d.name}
                      </SelectItem>
                    ))
                  )}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
              <Label htmlFor="oe-facility">Facility</Label>
              {facilityLocked ? (
                <p className="rounded-md border bg-muted/30 px-3 py-2 text-sm font-medium">
                  {facility || "From your proposal"}
                </p>
              ) : (
                <>
                  <Input
                    id="oe-facility"
                    list="oe-facility-options"
                    value={facility}
                    onChange={(e) => setFacility(e.target.value)}
                    placeholder="Choose or type a facility"
                  />
                  <datalist id="oe-facility-options">
                    {facilities.map((f) => (
                      <option key={f.id} value={f.name}>{f.name}</option>
                    ))}
                  </datalist>
                  <p className="text-xs text-muted-foreground">
                    For your report only — choose a facility you serve or write
                    in a new prospect. Not shared with the facility.
                  </p>
                </>
              )}
            </div>

            <SliderControl
              label="Price change vs current ASP"
              value={priceChangePctInt}
              onChange={setPriceChangePctInt}
              min={-20}
              max={20}
              step={1}
              format={(v) => `${v > 0 ? "+" : ""}${v}%`}
            />

            <SliderControl
              label="Target market share"
              value={targetSharePctInt}
              onChange={setTargetSharePctInt}
              min={0}
              max={100}
              step={1}
              format={(v) => `${v}%`}
            />

            <SliderControl
              label="Expected volume growth"
              value={volumeGrowthPctInt}
              onChange={setVolumeGrowthPctInt}
              min={-10}
              max={30}
              step={1}
              format={(v) => `${v > 0 ? "+" : ""}${v}%`}
            />
          </div>
        </CardContent>
      </Card>

      <BenchmarkPositionCard
        categoryBenchmarks={dbData?.categoryBenchmarks ?? []}
        priceChangePct={priceChangePct}
      />

      {!modelReady ? (
        <Card data-testid="opportunity-empty-state">
          <CardContent className="flex items-start gap-3 py-6 text-sm">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
            <div className="space-y-1">
              <p className="font-medium">{notReadyMessage}</p>
              <p className="text-muted-foreground">
                The opportunity figures, score and internal export stay hidden
                until they can be computed from your sales data or a deal
                handoff. Pick a facility you sell to, or analyze a proposal in
                the Deal Scorer and send it here.
              </p>
            </div>
          </CardContent>
        </Card>
      ) : (
        <>
          <p className="text-xs text-muted-foreground">
            {scopedFacilityId
              ? `Modeled for this facility (${facility.trim()})`
              : "Modeled across your book of business"}
          </p>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <StatCard
              icon={Target}
              label="Opportunity fit"
              value={OPPORTUNITY_FIT_LABEL[engine.fitBand]}
              valueClassName={fitColor}
              sublabel="Model estimate, not a probability"
              explains={explainFor("fit")}
            />
            <StatCard
              icon={TrendingUp}
              label="Incremental Revenue"
              value={`${engine.incrementalRevenue > 0 ? "+" : ""}${usd(engine.incrementalRevenue)}`}
              valueClassName="text-emerald-600"
              sublabel={`${usd(engine.currentRevenue)} → ${usd(engine.targetRevenue)}`}
              explains={[
                ...explainFor("incrementalRevenue"),
                ...explainFor("currentRevenue"),
              ]}
            />
            <StatCard
              icon={Boxes}
              label="Net Unit Impact"
              value={`${engine.netUnitImpact > 0 ? "+" : ""}${Math.round(engine.netUnitImpact)}`}
              valueClassName="text-emerald-600"
              sublabel="units vs current run-rate"
              explains={explainFor("netUnitImpact")}
            />
            <StatCard
              icon={MapPin}
              label="Territory Recurring Revenue"
              value={usd(engine.territoryRecurringRevenue)}
              valueClassName="text-emerald-600"
              sublabel="Counts toward the rep's territory number"
            />
            {engine.capitalRoboticRevenue > 0 && (
              <StatCard
                icon={Cpu}
                label="Capital / Robotic Revenue"
                value={usd(engine.capitalRoboticRevenue)}
                sublabel="Does not hit territory number"
              />
            )}
          </div>

          <Card className="border-primary/30">
            <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <CardTitle className="flex items-center gap-2 text-base">
                  <Target className="h-4 w-4 text-primary" />
                  Opportunity Fit &amp; Recommended Offer
                </CardTitle>
                <CardDescription>
                  {OPPORTUNITY_FIT_CAPTION}. Computed from the scenario above;
                  AI commentary appears beside it and never replaces it.
                </CardDescription>
              </div>
              <Button
                onClick={() => aiInsights.mutate(aiSnapshot)}
                disabled={aiInsights.isPending}
                className="shrink-0"
              >
                {aiInsights.isPending ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Generating…
                  </>
                ) : ai ? (
                  "Regenerate AI commentary"
                ) : (
                  "Generate AI commentary"
                )}
              </Button>
            </CardHeader>
            <CardContent className="space-y-5">
              <div className="grid gap-4 sm:grid-cols-3">
                <MiniStat
                  label="Opportunity fit"
                  value={OPPORTUNITY_FIT_LABEL[score.fit.band]}
                />
                <MiniStat
                  label="Competitive Threat"
                  value={score.fit.competitiveThreat ?? "—"}
                />
                <MiniStat
                  label="Recommended Action"
                  value={score.fit.recommendedAction}
                />
              </div>

              <div className="rounded-md border bg-muted/20 p-4">
                <p className="text-sm font-medium">Recommended Offer Structure</p>
                <ul className="mt-3 space-y-1.5 text-sm">
                  {keyedStrings(score.recommendedOffer.items).map(
                    ({ key, item }) => (
                      <li key={key} className="flex items-start gap-2">
                        <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-primary" />
                        <span>{item}</span>
                      </li>
                    ),
                  )}
                </ul>
              </div>

              {aiInsights.error && (
                <div className="flex items-start gap-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-800">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{aiInsights.error.message}</span>
                </div>
              )}

              {ai && (
                <div
                  className="space-y-3 rounded-md border border-dashed p-4 text-sm"
                  data-testid="opportunity-ai-commentary"
                >
                  <p className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                    <Sparkles className="h-3.5 w-3.5" />
                    {AI_COMMENTARY_LABEL}
                  </p>
                  {ai.fitRead && <p>{ai.fitRead}</p>}
                  {ai.competitiveThreat && (
                    <p>
                      <span className="text-muted-foreground">
                        Competitive threat:{" "}
                      </span>
                      {ai.competitiveThreat}
                    </p>
                  )}
                  {ai.recommendedAction && (
                    <p>
                      <span className="text-muted-foreground">
                        Suggested action:{" "}
                      </span>
                      {ai.recommendedAction}
                    </p>
                  )}
                  {ai.offerIdeas.length > 0 && (
                    <ul className="space-y-1">
                      {keyedStrings(ai.offerIdeas).map(({ key, item }) => (
                        <li key={key} className="flex items-start gap-2">
                          <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-muted-foreground" />
                          <span>{item}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                  {ai.offerRationale && (
                    <p className="text-muted-foreground">{ai.offerRationale}</p>
                  )}
                  {ai.opportunityScoreRead && (
                    <p className="text-muted-foreground">
                      {ai.opportunityScoreRead}
                    </p>
                  )}
                </div>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">Vendor Opportunity Score</CardTitle>
              <CardDescription>
                {OPPORTUNITY_SCORE_CAPTION}: weighted over the dimensions
                computed from your data and the scenario. A dimension with no
                data is left out and the weights are rescaled.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-6">
              <div className="flex items-baseline gap-2">
                <span className="text-4xl font-bold">{score.overall}</span>
                <span className="text-lg text-muted-foreground">/ 100</span>
                <span className="text-xs text-muted-foreground">
                  {OPPORTUNITY_SCORE_CAPTION.toLowerCase()}
                </span>
              </div>

              <div className="grid gap-6 md:grid-cols-2">
                <DimensionColumn title="Financial" dimensions={score.financial} />
                <DimensionColumn title="Strategic" dimensions={score.strategic} />
              </div>
            </CardContent>
          </Card>
        </>
      )}
    </div>
  )
})

function SliderControl({
  label,
  value,
  onChange,
  min,
  max,
  step,
  format,
}: {
  label: string
  value: number
  onChange: (v: number) => void
  min: number
  max: number
  step: number
  format: (v: number) => string
}) {
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <Label>{label}</Label>
        <span className="text-sm font-semibold tabular-nums">
          {format(value)}
        </span>
      </div>
      <Slider
        value={[value]}
        min={min}
        max={max}
        step={step}
        onValueChange={(vals) => onChange(vals[0] ?? min)}
      />
    </div>
  )
}

function StatCard({
  icon: Icon,
  label,
  value,
  valueClassName,
  sublabel,
  explains,
}: {
  icon: React.ComponentType<{ className?: string }>
  label: string
  value: string
  valueClassName?: string
  sublabel: string
  explains?: OpportunityOutputExplanation[]
}) {
  return (
    <Card>
      <CardContent className="space-y-1 pt-6">
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Icon className="h-4 w-4" />
          {label}
          {explains && explains.length > 0 && (
            <ExplainPopover explains={explains} />
          )}
        </div>
        <p className={cn("text-2xl font-bold", valueClassName)}>{value}</p>
        <p className="text-xs text-muted-foreground">{sublabel}</p>
      </CardContent>
    </Card>
  )
}

function ExplainPopover({
  explains,
}: {
  explains: OpportunityOutputExplanation[]
}) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label="How this number is calculated"
          className="ml-auto shrink-0 text-muted-foreground/70 transition-colors hover:text-foreground"
        >
          <Info className="h-3.5 w-3.5" />
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        collisionPadding={12}
        className="z-50 max-h-[60vh] w-80 max-w-[calc(100vw-2rem)] space-y-4 overflow-y-auto p-3 text-xs shadow-lg"
      >
        {explains.map((ex) => (
          <div key={ex.key} className="space-y-1.5">
            <p className="font-medium">{ex.title}</p>
            <p className="rounded bg-muted/50 px-1.5 py-1 font-mono text-[10px] text-muted-foreground">
              {ex.formula}
            </p>
            <div className="space-y-1">
              {ex.levers.map((lever) => (
                <div
                  key={lever.label}
                  className="flex items-start justify-between gap-2"
                >
                  <span className="text-muted-foreground">{lever.label}</span>
                  <span className="flex shrink-0 items-center gap-1.5 text-right tabular-nums">
                    <span>
                      {lever.value}
                      {lever.detail && (
                        <span className="text-muted-foreground">
                          {" "}
                          {lever.detail}
                        </span>
                      )}
                    </span>
                    <SourceBadge source={lever.source} />
                  </span>
                </div>
              ))}
            </div>
            {ex.note && (
              <p className="text-[10px] italic leading-snug text-muted-foreground">
                {ex.note}
              </p>
            )}
          </div>
        ))}
      </PopoverContent>
    </Popover>
  )
}

const SOURCE_BADGE_CLASS: Record<OpportunityLeverSource, string> = {
  slider: "border-primary/30 text-primary",
  "your data": "border-emerald-300 text-emerald-700 dark:text-emerald-400",
  default: "border-border text-muted-foreground",
  "deal handoff": "border-amber-300 text-amber-700 dark:text-amber-400",
}

function SourceBadge({ source }: { source: OpportunityLeverSource }) {
  return (
    <span
      className={cn(
        "rounded border px-1 py-px text-[9px] font-medium uppercase leading-none tracking-wide",
        SOURCE_BADGE_CLASS[source],
      )}
    >
      {source}
    </span>
  )
}

function MiniStat({ label, value }: { label: string; value: string }) {
  return (
    <div className="space-y-1">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="text-sm font-semibold">{value}</p>
    </div>
  )
}

function DimensionColumn({
  title,
  dimensions,
}: {
  title: string
  dimensions: ScoreDimension[]
}) {
  return (
    <div className="space-y-3">
      <p className="text-sm font-medium">{title}</p>
      <div className="space-y-3">
        {dimensions.map((d) => (
          <div key={d.key} className="space-y-1">
            <div className="flex items-center justify-between text-sm">
              <span>{d.label}</span>
              <span className="text-xs text-muted-foreground">
                {dimensionShareLabel(d.shareRounded)}
              </span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
              <div
                className="h-full rounded-full bg-primary"
                style={{ width: `${Math.min(100, Math.max(0, d.score))}%` }}
              />
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}
