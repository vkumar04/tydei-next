"use client"

import { useEffect, useMemo, useState } from "react"
import { useQuery } from "@tanstack/react-query"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Card, CardContent } from "@/components/ui/card"
import { Skeleton } from "@/components/ui/skeleton"
import { Label } from "@/components/ui/label"
import { Building, AlertTriangle } from "lucide-react"
import { queryKeys } from "@/lib/query-keys"
import {
  getFacilityCurrentStateForVendor,
  type VendorFacilityCurrentState,
} from "@/lib/actions/vendor-prospective"
import {
  computeFacilityProspectiveModel,
  DEFAULT_FACILITY_ASSUMPTIONS,
  type FacilityModelAssumptions,
} from "@/lib/financial-analysis/prospective-impact-model"
import {
  CurrentStateCards,
  FinancialAssumptionsCard,
  type RevenueMode,
} from "@/components/facility/analysis/dashboard/current-state-and-assumptions"

interface FacilityOption {
  id: string
  name: string
}

export interface FacilityCurrentStateSnapshot {
  facilityName: string
  currentVendorSpend: number
  netRevenue: number
  ebitda: number
  ebitdaMarginPct: number
  dcf: number
  dcfExplicit: number
  dcfTerminalValue: number
  annualCaseVolume: number
  revenueMode: RevenueMode
  avgReimbursementPerCase: number
  dcfPctOfEbitda: number
  discountRatePct: number
  cashFlowGrowthPct: number
  terminalGrowthPct: number
  dcfProjectionYears: number
}

const IMPLIED_SUPPLY_COST_PCT = 0.3

export function FacilityCurrentStatePanel({
  vendorId,
  facilities,
  syncFacilityId,
  locked = false,
  seedSupplySpend = null,
  onSnapshotChange,
}: {
  vendorId: string
  facilities: FacilityOption[]
  syncFacilityId?: string | null
  locked?: boolean
  seedSupplySpend?: number | null
  onSnapshotChange?: (snapshot: FacilityCurrentStateSnapshot | null) => void
}) {
  const [facilityId, setFacilityId] = useState<string>(
    () => syncFacilityId ?? facilities[0]?.id ?? "",
  )
  const [lastSyncedFacilityId, setLastSyncedFacilityId] = useState<
    string | null
  >(syncFacilityId ?? null)
  if (syncFacilityId && lastSyncedFacilityId !== syncFacilityId) {
    setLastSyncedFacilityId(syncFacilityId)
    if (facilities.some((f) => f.id === syncFacilityId)) {
      setFacilityId(syncFacilityId)
    }
  }

  const { data, isLoading } = useQuery({
    queryKey: queryKeys.prospectiveAnalysis.vendorFacilityCurrentState(
      vendorId,
      facilityId,
    ),
    queryFn: () => getFacilityCurrentStateForVendor(facilityId),
    enabled: Boolean(facilityId),
  })

  return (
    <Card>
      <CardContent className="space-y-4 pt-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h3 className="flex items-center gap-2 text-base font-semibold">
              <Building className="h-4 w-4 text-primary" />
              Facility Current State
            </h3>
            <p className="text-sm text-muted-foreground">
              The financial picture of the facility you&apos;re pitching —
              spend, revenue, EBITDA, and enterprise value (DCF).
            </p>
          </div>
          <div className="space-y-1">
            <Label htmlFor="fcs-facility" className="text-xs">
              Facility
            </Label>
            {locked ? (
              <p className="w-[240px] rounded-md border bg-muted/30 px-3 py-2 text-sm font-medium">
                {facilities.find((f) => f.id === facilityId)?.name ??
                  "From your proposal"}
              </p>
            ) : (
              <Select value={facilityId} onValueChange={setFacilityId}>
                <SelectTrigger id="fcs-facility" className="w-[240px]">
                  <SelectValue placeholder="Select a facility" />
                </SelectTrigger>
                <SelectContent>
                  {facilities.map((f) => (
                    <SelectItem key={f.id} value={f.id}>
                      {f.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </div>
        </div>

        {facilities.length === 0 ? (
          <p className="py-8 text-center text-sm text-muted-foreground">
            No related facilities yet. Once you have contracts, COG history, or
            a submitted proposal with a facility, it will appear here.
          </p>
        ) : isLoading || !data ? (
          <Skeleton className="h-[360px] rounded-xl" />
        ) : (
          <>
            {data.mode === "one_way" ? (
              <div className="flex items-start gap-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-800 dark:border-amber-700/50 dark:bg-amber-950/30 dark:text-amber-300">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>
                  One-way connection — the facility&apos;s actuals (case
                  volume, reimbursement) only flow to you on a two-way
                  connection. Your spend comes from your own COG data for
                  this facility; enter your own estimates for the rest.
                </span>
              </div>
            ) : !data.hasData ? (
              <div className="flex items-start gap-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-800 dark:border-amber-700/50 dark:bg-amber-950/30 dark:text-amber-300">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>
                  The facility&apos;s purchase data shows no purchases from you
                  in the last 12 months. Enter your spend estimate under
                  Financial Assumptions.
                </span>
              </div>
            ) : null}
            <FacilityCurrentStateModel
              key={`${facilityId}:${seedSupplySpend ?? ""}`}
              data={data}
              seedSupplySpend={seedSupplySpend}
              onSnapshotChange={onSnapshotChange}
            />
          </>
        )}
      </CardContent>
    </Card>
  )
}

function FacilityCurrentStateModel({
  data,
  seedSupplySpend = null,
  onSnapshotChange,
}: {
  data: VendorFacilityCurrentState
  seedSupplySpend?: number | null
  onSnapshotChange?: (snapshot: FacilityCurrentStateSnapshot | null) => void
}) {
  const seededSpend =
    seedSupplySpend && seedSupplySpend > 0
      ? seedSupplySpend
      : data.currentVendorSpend
  const cases = data.annualCaseVolume
  const coveredAvg =
    data.reimbursementCoverage.withRate > 0
      ? data.measuredReimbursement / data.reimbursementCoverage.withRate
      : 0
  const revenueIsImplied = data.measuredReimbursement <= data.currentVendorSpend
  const impliedPerCase =
    cases > 0 ? data.currentVendorSpend / IMPLIED_SUPPLY_COST_PCT / cases : 0

  const [assumptions, setAssumptions] = useState<FacilityModelAssumptions>(
    () => ({
      ...DEFAULT_FACILITY_ASSUMPTIONS,
      currentVendorSpend: seededSpend,
      annualCaseVolume: cases,
    }),
  )
  const [revenueMode, setRevenueMode] = useState<RevenueMode>(
    () => (revenueIsImplied ? "manual" : "actuals"),
  )
  const [avgReimbursementPerCase, setAvgReimbursementPerCase] = useState<number>(
    () => (coveredAvg > 0 ? coveredAvg : impliedPerCase),
  )

  const effectiveNetRevenue =
    revenueMode === "actuals"
      ? data.measuredReimbursement
      : avgReimbursementPerCase * assumptions.annualCaseVolume

  const effectiveAssumptions = useMemo<FacilityModelAssumptions>(
    () => ({ ...assumptions, netRevenue: effectiveNetRevenue }),
    [assumptions, effectiveNetRevenue],
  )

  const model = useMemo(
    () => computeFacilityProspectiveModel(effectiveAssumptions, 0),
    [effectiveAssumptions],
  )

  useEffect(() => {
    onSnapshotChange?.({
      facilityName: data.facilityName,
      currentVendorSpend: model.current.vendorSpend,
      netRevenue: model.current.netRevenue,
      ebitda: model.current.ebitda,
      ebitdaMarginPct: model.current.ebitdaMarginPct,
      dcf: model.current.dcf,
      dcfExplicit: model.current.dcfExplicit,
      dcfTerminalValue: model.current.dcfTerminalValue,
      annualCaseVolume: effectiveAssumptions.annualCaseVolume,
      revenueMode,
      avgReimbursementPerCase,
      dcfPctOfEbitda: effectiveAssumptions.dcfPctOfEbitda,
      discountRatePct: effectiveAssumptions.discountRatePct,
      cashFlowGrowthPct: effectiveAssumptions.cashFlowGrowthPct,
      terminalGrowthPct: effectiveAssumptions.terminalGrowthPct ?? 0.03,
      dcfProjectionYears: effectiveAssumptions.dcfProjectionYears,
    })
  }, [
    onSnapshotChange,
    data.facilityName,
    model,
    effectiveAssumptions,
    revenueMode,
    avgReimbursementPerCase,
  ])

  const twoWay = data.mode === "two_way"
  const spendFromData = data.hasData
  const seededFromDeal = Boolean(seedSupplySpend && seedSupplySpend > 0)
  const spendSublabel = spendFromData
    ? twoWay
      ? "The facility's purchases from you, last 12 months (two-way sync)"
      : "Your sales to this facility, last 12 months (your COG data)"
    : seededFromDeal
      ? "Pre-filled from your deal estimate — editable"
      : "Manual assumption — enter it under Financial Assumptions"
  const spendSourceNote = spendFromData
    ? twoWay
      ? "· the facility's purchases from you (two-way sync)"
      : "· your COG data for this facility (editable)"
    : seededFromDeal
      ? "· from your deal estimate (editable)"
      : "· your estimate"
  const assumptionsDescription = twoWay
    ? "Your spend is the facility's purchases from you, and case volume comes from the facility's shared data (two-way connection); annual cases can be overridden. Set the few figures only you know — every number recalculates instantly."
    : "One-way connection — facility actuals are not shared with your organization. Enter your own assumptions; every number recalculates instantly."

  return (
    <div className="space-y-4">
      <CurrentStateCards
        current={model.current}
        spendLabel="Your Spend at Facility"
        spendSublabel={spendSublabel}
      />
      <FinancialAssumptionsCard
        assumptions={effectiveAssumptions}
        onChange={setAssumptions}
        description={assumptionsDescription}
        spendRowLabel="Your spend at this facility"
        spendSourceNote={spendSourceNote}
        spendEditable={!twoWay || !spendFromData}
        revenue={{
          mode: revenueMode,
          onModeChange: setRevenueMode,
          avgReimbursementPerCase,
          onAvgReimbursementChange: setAvgReimbursementPerCase,
          measuredReimbursement: data.measuredReimbursement,
          coverage: data.reimbursementCoverage,
          annualCaseVolume: assumptions.annualCaseVolume,
          netRevenue: effectiveNetRevenue,
        }}
      />
    </div>
  )
}
