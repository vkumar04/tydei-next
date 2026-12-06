"use client"

import { clientErrorMessage, isActionFailure } from "@/lib/action-result"
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Gauge } from "lucide-react"
import { toast } from "sonner"

import { queryKeys } from "@/lib/query-keys"
import { useVendorBenchmarks } from "@/hooks/use-prospective"
import { blendConstructsToScenarios } from "@/lib/prospective-analysis/blend-constructs"
import {
  mapUsageRows,
  mapPricingRows,
} from "@/components/vendor/prospective/builder/file-handlers"
import type { ResolvedMapping } from "@/components/shared/uploads/field-spec"
import { normalizeSku } from "@/lib/contracts/normalize-sku"
import { seedConstructFromBenchmark } from "./construct-seed"
import {
  getVendorProspectiveAnalysis,
  type VendorProspectiveAnalysisInput,
} from "@/lib/actions/vendor-prospective"
import type { VendorContractVariant } from "@/lib/prospective-analysis/vendor-prospective-analyzer"
import type { VendorProposal } from "@/lib/actions/prospective"
import { type OppEngineHandoff } from "./OpportunityEngineSection"
import {
  NO_PROPOSAL,
  makeConstruct,
  constructToDeal,
  type ConstructForm,
} from "./deal-scorer/construct-form"
import { computeConstructBlankReasons } from "./deal-scorer/construct-blank-reasons"
import { estimateCategorySpendFromFiles } from "./deal-scorer/estimate-category-spend"
import { useProposalHydration } from "./deal-scorer/use-proposal-hydration"
import { useFacilityActualsSync } from "./deal-scorer/use-facility-actuals-sync"
import { DealInputsHeader } from "./deal-scorer/DealInputsHeader"
import { ConstructsTable } from "./deal-scorer/ConstructsTable"
import { AssumptionFields } from "./deal-scorer/AssumptionFields"
import { ResultsView } from "./deal-scorer/DealScorerResults"
import { ReadOnlyGuard } from "@/components/shared/auth/can"

interface FacilityOption {
  id: string
  name: string
}

interface DealScorerSectionProps {
  facilities: FacilityOption[]
  proposals: VendorProposal[]
  vendorId: string
  onDealAnalyzed?: (deal: OppEngineHandoff) => void
  preselectedProposalId?: string | null
  onProposalAttached?: (proposalId: string | null) => void
  embedded?: boolean
  beforeAnalyze?: () => Promise<
    { proposalId: string; facilityId: string | null } | "abort" | null
  >
  builderCategories?: string[]
  builderFacilityId?: string | null
}

export function DealScorerSection({ facilities, proposals, vendorId, onDealAnalyzed, preselectedProposalId, onProposalAttached, embedded = false, beforeAnalyze, builderCategories = [], builderFacilityId = null }: DealScorerSectionProps) {
  const queryClient = useQueryClient()
  const [facilityId, setFacilityId] = useState<string>("")
  const [proposalRowId, setProposalRowId] = useState<string>(NO_PROPOSAL)
  const [detachRequested, setDetachRequested] = useState(false)
  const [contractVariant, setContractVariant] =
    useState<VendorContractVariant>("USAGE_SPEND")
  const [constructs, setConstructs] = useState<ConstructForm[]>(() => [
    makeConstruct(),
  ])
  const { data: benchmarks } = useVendorBenchmarks(vendorId)
  const [proposalCategories, setProposalCategories] = useState<string[]>([])
  const effectiveCategories = useMemo(
    () =>
      Array.from(
        new Set(
          [...(builderCategories ?? []), ...proposalCategories].filter(Boolean),
        ),
      ),
    [builderCategories, proposalCategories],
  )
  const benchmarkCategories = useMemo(
    () =>
      [
        ...new Set([
          ...(benchmarks ?? []).map((b) => b.category),
          ...effectiveCategories,
        ]),
      ]
        .filter((c) => c && c !== "Uncategorized")
        .sort(),
    [benchmarks, effectiveCategories],
  )
  const benchmarkById = useMemo(
    () => new Map((benchmarks ?? []).map((b) => [b.id, b])),
    [benchmarks],
  )
  const [benchPick, setBenchPick] = useState("")
  const firstCategory = effectiveCategories[0]
  const [backfilledCategory, setBackfilledCategory] = useState<
    string | undefined
  >(undefined)
  if (firstCategory && firstCategory !== backfilledCategory) {
    setBackfilledCategory(firstCategory)
    setConstructs((prev) =>
      prev.some((c) => !c.category.trim())
        ? prev.map((c) =>
            c.category.trim() ? c : { ...c, category: firstCategory },
          )
        : prev,
    )
  }
  const analyzeSeqRef = useRef(0)
  const [usageVolumeBySku, setUsageVolumeBySku] = useState<Map<string, number>>(
    () => new Map(),
  )
  const [currentPriceBySku, setCurrentPriceBySku] = useState<Map<string, number>>(
    () => new Map(),
  )
  const [usageLoadedCount, setUsageLoadedCount] = useState(0)
  const [priceLoadedCount, setPriceLoadedCount] = useState(0)

  const usageCurrentRevenue = useMemo(() => {
    let sum = 0
    for (const [sku, price] of currentPriceBySku) {
      sum += price * (usageVolumeBySku.get(sku) ?? 0)
    }
    return sum
  }, [currentPriceBySku, usageVolumeBySku])

  function estimateCategorySpend(category: string): number {
    return estimateCategorySpendFromFiles(category, {
      benchmarks,
      currentPriceBySku,
      usageVolumeBySku,
      usageCurrentRevenue,
      currentShare,
    })
  }

  const [lastPreselectedId, setLastPreselectedId] = useState<
    typeof preselectedProposalId
  >(undefined)
  if (preselectedProposalId !== lastPreselectedId) {
    setLastPreselectedId(preselectedProposalId)
    if (preselectedProposalId) {
      setProposalRowId(preselectedProposalId)
      setDetachRequested(false)
    }
  }

  const onProposalAttachedRef = useRef(onProposalAttached)
  useLayoutEffect(() => {
    onProposalAttachedRef.current = onProposalAttached
  })
  useEffect(() => {
    onProposalAttachedRef.current?.(
      proposalRowId === NO_PROPOSAL ? null : proposalRowId,
    )
  }, [proposalRowId])

  const [targetMargin, setTargetMargin] = useState("40")
  const [floorMargin, setFloorMargin] = useState("25")
  const [currentShare, setCurrentShare] = useState("")
  const [uncategorizedSpend, setUncategorizedSpend] = useState(0)
  const [targetShare, setTargetShare] = useState("")
  const [categorySpends, setCategorySpends] = useState<
    { _uid: string; category: string; spend: string }[]
  >(() => [{ _uid: crypto.randomUUID(), category: "", spend: "" }])
  const [internalUnitCost, setInternalUnitCost] = useState("")
  const [equipmentCost, setEquipmentCost] = useState("")
  const [maintenanceCost, setMaintenanceCost] = useState("")
  const [termMonths, setTermMonths] = useState("60")
  const [interestRate, setInterestRate] = useState("5")
  const [discountRate, setDiscountRate] = useState("10")

  useProposalHydration(proposalRowId, {
    setFacilityId,
    setProposalCategories,
    setCategorySpends,
    setUsageVolumeBySku,
    setUsageLoadedCount,
    setCurrentPriceBySku,
    setPriceLoadedCount,
    setTargetMargin,
    setFloorMargin,
    setCurrentShare,
    setInternalUnitCost,
    setContractVariant,
    setEquipmentCost,
    setMaintenanceCost,
    setTermMonths,
    setInterestRate,
    setDiscountRate,
    setTargetShare,
    setConstructs,
  })

  const isCapital = useMemo(
    () =>
      contractVariant === "CAPITAL_OUTRIGHT" ||
      contractVariant === "CAPITAL_LEASE" ||
      contractVariant === "CAPITAL_TIE_IN",
    [contractVariant],
  )

  const actualsSyncMode = useFacilityActualsSync(facilityId, benchmarks, {
    setCurrentPriceBySku,
    setPriceLoadedCount,
    setUsageVolumeBySku,
    setUsageLoadedCount,
    backfillFromReference,
    setCurrentShare,
    setUncategorizedSpend,
    setCategorySpends,
  })

  const mutation = useMutation({
    mutationFn: async (input: VendorProspectiveAnalysisInput) => {
      const result = await getVendorProspectiveAnalysis(input)
      if (isActionFailure(result)) throw new Error(result.error)
      return result
    },
    onSuccess: (_result, input) => {
      if (input.proposalRowId) {
        queryClient.invalidateQueries({ queryKey: queryKeys.prospective.all })
        toast.success("Score attached to the selected proposal")
      }
    },
    onError: (err: Error) =>
      toast.error(clientErrorMessage(err, "Failed to analyze deal")),
  })

  async function handleAnalyze() {
    let effFacilityId = facilityId || builderFacilityId || ""
    let effProposalId = proposalRowId
    if (beforeAnalyze && proposalRowId === NO_PROPOSAL && !detachRequested) {
      const saved = await beforeAnalyze()
      if (saved === "abort") return
      if (saved) {
        effProposalId = saved.proposalId
        setProposalRowId(saved.proposalId)
        if (saved.facilityId) {
          effFacilityId = saved.facilityId
          setFacilityId(saved.facilityId)
        }
      }
    }
    if (!effFacilityId) {
      toast.error(
        embedded
          ? "Complete the proposal above (facility + a product), then Analyze."
          : "Select a facility first",
      )
      return
    }
    const { scenarios: blended, currentAnnualSpend } =
      blendConstructsToScenarios(constructs.map(constructToDeal))

    if (blended.length === 0) {
      toast.error("Add at least one construct with a price and annual volume")
      return
    }

    const categorySpendSum = categorySpends.reduce(
      (acc, r) => acc + (r.spend ? Number(r.spend) : 0),
      0,
    )

    if (onDealAnalyzed) {
      const totalVolume = blended[0]?.estimatedAnnualVolume ?? 0
      const blendedCurrentUnit =
        totalVolume > 0 ? currentAnnualSpend / totalVolume : 0
      const targetUnit =
        blended.find((s) => s.scenarioName === "Target")?.unitPrice ?? 0
      const priceChangePct =
        blendedCurrentUnit > 0 && targetUnit > 0
          ? (targetUnit - blendedCurrentUnit) / blendedCurrentUnit
          : 0
      analyzeSeqRef.current += 1
      onDealAnalyzed({
        proposalId: `step1-${effFacilityId}-${analyzeSeqRef.current}`,
        savedProposalId:
          effProposalId !== NO_PROPOSAL ? effProposalId : null,
        facilityId: effFacilityId,
        priceChangePct,
        targetSharePct: targetShare ? Number(targetShare) : null,
        capitalRevenue:
          isCapital && equipmentCost ? Number(equipmentCost) : null,
        facilitySupplySpend: categorySpendSum > 0 ? categorySpendSum : null,
        currentRevenue:
          currentAnnualSpend > 0
            ? currentAnnualSpend
            : usageCurrentRevenue > 0
              ? usageCurrentRevenue
              : null,
        currentSharePct: currentShare !== "" ? Number(currentShare) : null,
        constructs: constructs.map((c) => ({
          productName: c.productName.trim() || "(unnamed)",
          category: c.category.trim() || undefined,
          ...constructToDeal(c),
        })),
      })
    }

    mutation.mutate({
      facilityId: effFacilityId,
      contractVariant,
      pricingScenarios: blended,
      constructs: constructs.map((c) => ({
        benchmarkId: c.benchmarkId,
        productName: c.productName.trim(),
        category: c.category.trim() || undefined,
        ...constructToDeal(c),
      })),
      currentAnnualSpend,
      targetGrossMarginPercent: Number(targetMargin) / 100,
      minimumAcceptableGrossMarginPercent: Number(floorMargin) / 100,
      ...(() => {
        const rows = categorySpends
          .map((r) => ({
            category: r.category.trim(),
            spend: r.spend ? Number(r.spend) : null,
          }))
          .filter((r) => r.category !== "" || (r.spend ?? 0) > 0)
        const sum = rows.reduce((acc, r) => acc + (r.spend ?? 0), 0)
        return {
          facilityEstimatedAnnualSpend: sum > 0 ? sum : undefined,
          estimatedCategorySpends: rows.length > 0 ? rows : undefined,
        }
      })(),
      internalUnitCost:
        internalUnitCost && Number(internalUnitCost) > 0
          ? Number(internalUnitCost)
          : undefined,
      facilityCurrentVendorShare: currentShare
        ? Number(currentShare) / 100
        : undefined,
      facilityCurrentVendorRevenue:
        currentAnnualSpend > 0
          ? currentAnnualSpend
          : usageCurrentRevenue > 0
            ? usageCurrentRevenue
            : undefined,
      targetVendorShare: targetShare ? Number(targetShare) / 100 : undefined,
      capitalDetails:
        isCapital && equipmentCost
          ? {
              equipmentCost: Number(equipmentCost),
              annualMaintenanceCost: maintenanceCost
                ? Number(maintenanceCost)
                : 0,
              termMonths: Number(termMonths) > 0 ? Number(termMonths) : 60,
              interestRate: Number(interestRate) >= 0 ? Number(interestRate) / 100 : 0.05,
              discountRate: Number(discountRate) >= 0 ? Number(discountRate) / 100 : 0.1,
            }
          : undefined,
      proposalRowId: effProposalId !== NO_PROPOSAL ? effProposalId : undefined,
    })
  }

  function updateConstruct(uid: string, patch: Partial<ConstructForm>) {
    setConstructs((prev) =>
      prev.map((c) => (c._uid === uid ? { ...c, ...patch } : c)),
    )
  }

  function addConstruct() {
    setConstructs((prev) => [...prev, makeConstruct()])
  }

  function handleUsageImport(
    rows: Record<string, string>[],
    mapping: ResolvedMapping,
    meta: { fileName: string; headers: string[] },
  ) {
    const result = mapUsageRows(meta.headers, rows, mapping)
    if (!result.ok) {
      toast.error("Usage file needs a product-name column")
      return
    }
    const map = new Map<string, number>()
    for (const p of result.products) {
      const sku = normalizeSku(p.refNumber)
      if (!sku) continue
      map.set(sku, p.historicalAvgVolume ?? p.projectedVolume ?? 0)
    }
    setUsageVolumeBySku(map)
    setUsageLoadedCount(map.size)
    backfillFromReference({ volume: map })
    toast.success(`Usage loaded — ${map.size} products (volume reference)`)
  }

  function handlePriceImport(
    rows: Record<string, string>[],
    mapping: ResolvedMapping,
    meta: { fileName: string; headers: string[] },
  ) {
    const result = mapPricingRows(meta.headers, rows, mapping)
    if (!result.ok) {
      toast.error("Price file needs a product name or reference column")
      return
    }
    const map = new Map<string, number>()
    for (const p of result.products) {
      const sku = normalizeSku(p.refNumber)
      if (!sku || !(p.proposedPrice > 0)) continue
      map.set(sku, p.proposedPrice)
    }
    setCurrentPriceBySku(map)
    setPriceLoadedCount(map.size)
    backfillFromReference({ price: map })
    toast.success(`Current prices loaded — ${map.size} products`)
  }

  function backfillFromReference(ref: {
    volume?: Map<string, number>
    price?: Map<string, number>
  }) {
    setConstructs((prev) =>
      prev.map((c) => {
        const b = c.benchmarkId ? benchmarkById.get(c.benchmarkId) : null
        if (!b) return c
        const sku = normalizeSku(b.itemNumber)
        const v = ref.volume?.get(sku)
        const p = ref.price?.get(sku)
        return {
          ...c,
          annualVolume: !c.annualVolume && v != null ? String(v) : c.annualVolume,
          current: !c.current && p != null ? String(p) : c.current,
        }
      }),
    )
  }

  function removeConstruct(uid: string) {
    setConstructs((prev) =>
      prev.length <= 1 ? prev : prev.filter((c) => c._uid !== uid),
    )
  }

  const constructBlankReasons = useMemo(
    () =>
      computeConstructBlankReasons(
        constructs,
        priceLoadedCount,
        usageLoadedCount,
      ),
    [constructs, priceLoadedCount, usageLoadedCount],
  )

  function addBenchmarkConstruct(benchmarkId: string) {
    const b = benchmarkById.get(benchmarkId)
    if (!b) return
    const productName = `${b.itemNumber} — ${b.productName}`.slice(0, 90)
    const sku = normalizeSku(b.itemNumber)
    const seeded = seedConstructFromBenchmark(b, {
      price: currentPriceBySku.get(sku),
      volume: usageVolumeBySku.get(sku),
    })
    const seededCat =
      b.category && b.category !== "Uncategorized"
        ? b.category
        : (effectiveCategories[0] ?? "")
    setConstructs((prev) => {
      const blankIdx = prev.findIndex(
        (c) =>
          !c.benchmarkId &&
          !c.productName &&
          !c.current &&
          !c.floor &&
          !c.target &&
          !c.ask &&
          !c.annualVolume,
      )
      const seed = makeConstruct({
        benchmarkId: b.id,
        productName,
        category: seededCat,
        ...seeded,
      })
      if (blankIdx >= 0) {
        return prev.map((c, i) =>
          i === blankIdx ? { ...seed, _uid: c._uid } : c,
        )
      }
      return [...prev, seed]
    })
  }

  const effectiveFacilityId = facilityId || builderFacilityId || ""
  const inheritedFacilityName =
    facilities.find((f) => f.id === effectiveFacilityId)?.name ?? null
  const inheritInputs = embedded

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Deal Scorer</CardTitle>
          <CardDescription>
            Build the deal product-by-product — Current / Floor / Target / Ask
            pricing per construct — and see margin, payback, and penetration
            upside. Attach the score to a proposal to push it into the
            Opportunity Engine.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-6">
          <DealInputsHeader
            embedded={embedded}
            inheritInputs={inheritInputs}
            inheritedFacilityName={inheritedFacilityName}
            usageLoadedCount={usageLoadedCount}
            priceLoadedCount={priceLoadedCount}
            actualsSyncMode={actualsSyncMode}
            facilityId={facilityId}
            setFacilityId={setFacilityId}
            facilities={facilities}
            contractVariant={contractVariant}
            setContractVariant={setContractVariant}
            proposalRowId={proposalRowId}
            onProposalRowChange={(v) => {
              setProposalRowId(v)
              setDetachRequested(v === NO_PROPOSAL)
            }}
            proposals={proposals}
            onUsageImport={handleUsageImport}
            onPriceImport={handlePriceImport}
          />

          <ConstructsTable
            constructs={constructs}
            benchmarks={benchmarks}
            benchmarkById={benchmarkById}
            benchmarkCategories={benchmarkCategories}
            constructBlankReasons={constructBlankReasons}
            benchPick={benchPick}
            onPickBenchmark={(v) => {
              addBenchmarkConstruct(v)
              setBenchPick("")
            }}
            onAddConstruct={addConstruct}
            onUpdateConstruct={updateConstruct}
            onRemoveConstruct={removeConstruct}
          />

          <AssumptionFields
            targetMargin={targetMargin}
            setTargetMargin={setTargetMargin}
            floorMargin={floorMargin}
            setFloorMargin={setFloorMargin}
            currentShare={currentShare}
            setCurrentShare={setCurrentShare}
            uncategorizedSpend={actualsSyncMode === "two_way" ? uncategorizedSpend : 0}
            targetShare={targetShare}
            setTargetShare={setTargetShare}
            categorySpends={categorySpends}
            setCategorySpends={setCategorySpends}
            benchmarkCategories={benchmarkCategories}
            estimateCategorySpendFromFiles={estimateCategorySpend}
            internalUnitCost={internalUnitCost}
            setInternalUnitCost={setInternalUnitCost}
            isCapital={isCapital}
            equipmentCost={equipmentCost}
            setEquipmentCost={setEquipmentCost}
            maintenanceCost={maintenanceCost}
            setMaintenanceCost={setMaintenanceCost}
            termMonths={termMonths}
            setTermMonths={setTermMonths}
            interestRate={interestRate}
            setInterestRate={setInterestRate}
            discountRate={discountRate}
            setDiscountRate={setDiscountRate}
          />

          <div className="flex justify-end">
            <ReadOnlyGuard title="Read-only access can't analyze deals">
              <Button onClick={handleAnalyze} disabled={mutation.isPending}>
                <Gauge className="mr-2 h-4 w-4" />
                {mutation.isPending ? "Analyzing…" : "Analyze deal"}
              </Button>
            </ReadOnlyGuard>
          </div>
        </CardContent>
      </Card>

      {mutation.data && <ResultsView result={mutation.data} />}
    </div>
  )
}
