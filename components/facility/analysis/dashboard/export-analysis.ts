import { toast } from "sonner"
import { toCSV, buildReportFilename } from "@/lib/reports/csv-export"
import { formatCurrency } from "@/lib/formatting"
import type { FacilityModelAssumptions } from "@/lib/financial-analysis/prospective-impact-model"
import type { AnalysisReportPayload } from "@/lib/pdf"
import {
  estimatedCoverageSuffix,
  formatPricedMarginPct,
  pricedCoverageLabel,
} from "@/lib/case-costing/priced-margin"
import { contractedMarginNote } from "@/lib/case-costing/reimbursement-display"
import {
  CONVERSION_TARGETS_LABEL,
  EV_MODELED_LABEL,
  OPPORTUNITY_SCORE_NEEDS_MEASURED_REVENUE,
  ebitdaBasisLabel,
  netRevenueBasisLabel,
  type DashboardModel,
} from "./model"
import { usdCompact } from "./format"

function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob)
  const a = document.createElement("a")
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  URL.revokeObjectURL(url)
}

const pct1 = (n: number) => `${n.toFixed(1)}%`
const pct0 = (n: number) => `${Math.round(n)}%`

export function buildNarrative(
  model: DashboardModel,
  assumptions: FacilityModelAssumptions,
): string {
  const { current, impact } = model.prospective
  const supplyPct =
    current.netRevenue > 0 ? (current.vendorSpend / current.netRevenue) * 100 : 0
  const expected = impact.enterpriseValue.find((e) => e.scenario === "expected")
  const terminalGrowth = assumptions.terminalGrowthPct ?? 0.03

  const state =
    `This facility runs ${usdCompact(current.netRevenue)} of net revenue ` +
    `(${netRevenueBasisLabel(model.revenueBasis)}) against ` +
    `${usdCompact(current.vendorSpend)} of annual supply spend (${pct0(supplyPct)} of revenue), ` +
    `producing ${usdCompact(current.ebitda)} of EBITDA at an ${ebitdaBasisLabel(current.ebitdaMarginPct)}. ` +
    `Discounting ${assumptions.dcfProjectionYears} years of distributable cash flow ` +
    `(${pct0(assumptions.dcfPctOfEbitda * 100)} of EBITDA) at ${pct0(assumptions.discountRatePct * 100)} ` +
    `with ${pct1(terminalGrowth * 100)} terminal growth yields an enterprise value (DCF) of ` +
    `${usdCompact(current.dcf)} — ${usdCompact(current.dcfExplicit)} from the explicit ` +
    `${assumptions.dcfProjectionYears}-year window plus ${usdCompact(current.dcfTerminalValue)} of terminal value.`

  const lift =
    impact.annualSupplySavings > 0
      ? ` A negotiated ${usdCompact(impact.annualSupplySavings)}/yr supply saving ` +
        `(${pct1(impact.savingsPctOfSpend * 100)} of spend) flows straight to EBITDA, lifting it to ` +
        `${usdCompact(impact.futureEbitda)} (+${impact.impactToMarginPoints.toFixed(2)} margin pts)` +
        (expected
          ? ` and adding ${usdCompact(expected.incrementalEv)} of enterprise value at a ${expected.multiple}x exit.`
          : ".")
      : " Model a negotiated supply saving in the Prospective Impact section to see the EBITDA and enterprise-value lift."

  return state + lift
}

export function buildAnalysisCsv(
  model: DashboardModel,
  assumptions: FacilityModelAssumptions,
): string {
  const { current, impact } = model.prospective

  const summary = toCSV({
    columns: [
      { key: "metric", label: "Metric" },
      { key: "value", label: "Value" },
    ],
    rows: [
      { metric: "Current Vendor Spend", value: current.vendorSpend },
      {
        metric: `Net Revenue (${netRevenueBasisLabel(model.revenueBasis)})`,
        value: current.netRevenue,
      },
      {
        metric: `EBITDA (${ebitdaBasisLabel(current.ebitdaMarginPct)})`,
        value: current.ebitda,
      },
      { metric: "DCF (enterprise value)", value: current.dcf },
      { metric: "DCF — explicit window", value: current.dcfExplicit },
      { metric: "DCF — terminal value", value: current.dcfTerminalValue },
      { metric: "Negotiated Annual Savings", value: impact.annualSupplySavings },
      { metric: "Impact to EBITDA", value: impact.impactToEbitda },
      { metric: "Impact to Margin (pts)", value: impact.impactToMarginPoints },
      { metric: "Impact to Distributable Cash Flow", value: impact.impactToDistributableCashFlow },
      { metric: "$ Impact per Case", value: impact.impactPerCase },
    ],
  })

  const categories = toCSV({
    columns: [
      { key: "category", label: "Category" },
      { key: "spend", label: "Spend" },
      { key: "asp", label: "ASP" },
      { key: "share", label: "Share", format: (v) => pct1((v as number) * 100) },
    ],
    rows: model.categoryAsp as unknown as Record<string, unknown>[],
  })

  const vendors = toCSV({
    columns: [
      { key: "vendor", label: "Vendor" },
      { key: "spend", label: "Spend" },
      { key: "share", label: "Share of Facility Spend", format: (v) => pct1((v as number) * 100) },
    ],
    rows: model.vendorShare as unknown as Record<string, unknown>[],
  })

  const supplySpend = toCSV({
    columns: [
      { key: "category", label: "Category" },
      { key: "spend", label: "Supply Spend" },
      { key: "share", label: "Share of Spend", format: (v) => pct1((v as number) * 100) },
    ],
    rows: model.supplySpend as unknown as Record<string, unknown>[],
  })

  const individualImpact = toCSV({
    columns: [
      { key: "category", label: "Category" },
      { key: "annualImpact", label: "Annual Impact" },
      {
        key: "marginLiftPoints",
        label: "Margin Lift (pts of facility revenue)",
        format: (v) => (v as number).toFixed(2),
      },
    ],
    rows: model.categoryImpact as unknown as Record<string, unknown>[],
  })

  const assumptionsCsv = toCSV({
    columns: [
      { key: "assumption", label: "Assumption" },
      { key: "value", label: "Value" },
    ],
    rows: [
      { assumption: "Annual case volume", value: assumptions.annualCaseVolume },
      { assumption: "EBITDA margin", value: pct1(assumptions.ebitdaMarginPct * 100) },
      { assumption: "Distributable cash flow % of EBITDA", value: pct1(assumptions.dcfPctOfEbitda * 100) },
      { assumption: "Discount rate", value: pct1(assumptions.discountRatePct * 100) },
      { assumption: "Cash flow growth", value: pct1(assumptions.cashFlowGrowthPct * 100) },
      { assumption: "Terminal growth", value: pct1((assumptions.terminalGrowthPct ?? 0.03) * 100) },
      { assumption: "DCF projection years", value: assumptions.dcfProjectionYears },
      ...marginRows(model),
    ],
  })

  const narrativeCsv = toCSV({
    columns: [{ key: "narrative", label: "Narrative" }],
    rows: [{ narrative: buildNarrative(model, assumptions) }],
  })

  const ev = toCSV({
    columns: [
      { key: "basis", label: "Basis" },
      { key: "multiple", label: "Multiple" },
      { key: "currentEv", label: "Current EV" },
      { key: "futureEv", label: "Future EV" },
      { key: "incrementalEv", label: "Incremental EV" },
    ],
    rows: [
      {
        basis: EV_MODELED_LABEL,
        multiple: model.enterpriseValue.multiple,
        currentEv: model.enterpriseValue.currentEv,
        futureEv: model.enterpriseValue.futureEv,
        incrementalEv: model.enterpriseValue.incrementalEv,
      },
    ],
  })

  const score = model.opportunityScore
  const opportunityScore = score
    ? toCSV({
        columns: [
          { key: "component", label: "Component" },
          { key: "target", label: "Stated Target" },
          { key: "weight", label: "Weight" },
          { key: "score", label: "Score (0-100)" },
          { key: "weightedContribution", label: "Weighted Points" },
        ],
        rows: [
          ...score.components.map((c) => ({
            component: c.label,
            target: c.target ?? "",
            weight: Math.round(c.weight * 10) / 10,
            score: c.score,
            weightedContribution: c.weightedContribution,
          })),
          {
            component: "Overall (Modeled score)",
            target: "",
            weight: 100,
            score: score.overall,
            weightedContribution: score.overall,
          },
        ],
      })
    : toCSV({
        columns: [{ key: "note", label: "Note" }],
        rows: [{ note: OPPORTUNITY_SCORE_NEEDS_MEASURED_REVENUE }],
      })

  const conversionTargets = toCSV({
    columns: [
      { key: "category", label: "Category" },
      { key: "savingsOpportunity", label: "Savings" },
      { key: "pctOfTotalBenefit", label: "% of Benefit", format: (v) => pct1((v as number) * 100) },
      { key: "cumulativeBenefitPct", label: "Cumulative Benefit", format: (v) => pct1((v as number) * 100) },
      { key: "volumeSharePct", label: "Quantity Share", format: (v) => pct1((v as number) * 100) },
    ],
    rows: model.conversionTargets.targets as unknown as Record<string, unknown>[],
  })

  const conversionHeadline = toCSV({
    columns: [{ key: "headline", label: "Headline" }],
    rows: model.conversionTargets.headline
      ? [{ headline: model.conversionTargets.headline }]
      : [],
  })

  const unallocated =
    model.conversionTargets.unallocatedBenefit > 0
      ? [
          toCSV({
            columns: [{ key: "note", label: "Not recommended" }],
            rows: [
              {
                note: `${formatCurrency(model.conversionTargets.unallocatedBenefit)} of the modeled saving falls on uncategorized spend`,
              },
            ],
          }),
        ]
      : []

  return [
    "Current State Analysis",
    narrativeCsv,
    "",
    "Summary",
    summary,
    "",
    "Financial Assumptions",
    assumptionsCsv,
    "",
    "Category Spend & ASP",
    categories,
    "",
    "Vendor share of facility spend",
    vendors,
    "",
    "Supply spend by category",
    supplySpend,
    "",
    "Individual Impact by Category",
    individualImpact,
    "",
    "Enterprise Value Impact",
    ev,
    "",
    "AI Prospective Impact Engine",
    "",
    "Opportunity Score",
    opportunityScore,
    "",
    `Conversion Targets: ${CONVERSION_TARGETS_LABEL}`,
    ...(model.conversionTargets.headline ? [conversionHeadline] : []),
    conversionTargets,
    ...unallocated,
  ].join("\n")
}

function marginRows(model: DashboardModel): { assumption: string; value: string }[] {
  const m = model.margin
  if (m.caseCount === 0) {
    return [{ assumption: "Facility case margin", value: "— (no case data)" }]
  }
  const measured = formatPricedMarginPct(m.measuredPct === null ? null : m.measuredPct * 100)
  const note = contractedMarginNote({
    contractedMarginPct: m.contractedPct === null ? null : m.contractedPct * 100,
    estimatedCaseCount: m.estimatedCaseCount,
  })
  return [
    {
      assumption: "Facility case margin",
      value: `${measured} (${pricedCoverageLabel(m.pricedCaseCount, m.caseCount)}${estimatedCoverageSuffix(
        m.estimatedCaseCount,
      )}${note ? ` · ${note}` : ""})`,
    },
  ]
}

export function downloadAnalysisCsv(
  model: DashboardModel,
  assumptions: FacilityModelAssumptions,
): void {
  triggerDownload(
    new Blob([buildAnalysisCsv(model, assumptions)], {
      type: "text/csv;charset=utf-8",
    }),
    buildReportFilename("Current State Analysis"),
  )
}

export function buildAnalysisPdfPayload(
  model: DashboardModel,
  assumptions: FacilityModelAssumptions,
  sourceLabel: string,
): AnalysisReportPayload {
  const { current, impact } = model.prospective
  return {
    sourceLabel,
    narrative: buildNarrative(model, assumptions),
    current: {
      vendorSpend: current.vendorSpend,
      netRevenue: current.netRevenue,
      ebitda: current.ebitda,
      dcf: current.dcf,
      dcfExplicit: current.dcfExplicit,
      dcfTerminalValue: current.dcfTerminalValue,
    },
    impact: {
      annualSupplySavings: impact.annualSupplySavings,
      impactToEbitda: impact.impactToEbitda,
      impactToMarginPoints: impact.impactToMarginPoints,
      impactToDistributableCashFlow: impact.impactToDistributableCashFlow,
      impactPerCase: impact.impactPerCase,
    },
    assumptions: {
      netRevenue: assumptions.netRevenue,
      currentVendorSpend: assumptions.currentVendorSpend,
      annualCaseVolume: assumptions.annualCaseVolume,
      ebitdaMarginPct: assumptions.ebitdaMarginPct,
      dcfPctOfEbitda: assumptions.dcfPctOfEbitda,
      discountRatePct: assumptions.discountRatePct,
      cashFlowGrowthPct: assumptions.cashFlowGrowthPct,
      terminalGrowthPct: assumptions.terminalGrowthPct ?? 0.03,
      dcfProjectionYears: assumptions.dcfProjectionYears,
    },
    categoryAsp: model.categoryAsp.map((c) => ({
      category: c.category,
      spend: c.spend,
      asp: c.asp,
      share: c.share,
    })),
    vendorShare: model.vendorShare.map((v) => ({
      vendor: v.vendor,
      spend: v.spend,
      share: v.share,
    })),
    supplySpend: model.supplySpend.map((c) => ({
      category: c.category,
      spend: c.spend,
      share: c.share,
    })),
    categoryImpact: model.categoryImpact.map((c) => ({
      category: c.category,
      annualImpact: c.annualImpact,
      marginLiftPoints: c.marginLiftPoints,
    })),
    margin: {
      measuredPct: model.margin.measuredPct,
      contractedPct: model.margin.contractedPct,
      pricedCaseCount: model.margin.pricedCaseCount,
      estimatedCaseCount: model.margin.estimatedCaseCount,
      caseCount: model.margin.caseCount,
    },
    netRevenueBasis: netRevenueBasisLabel(model.revenueBasis),
    ebitdaBasis: ebitdaBasisLabel(current.ebitdaMarginPct),
    enterpriseValue: {
      scenario: model.enterpriseValue.scenario,
      multiple: model.enterpriseValue.multiple,
      currentEv: model.enterpriseValue.currentEv,
      futureEv: model.enterpriseValue.futureEv,
      incrementalEv: model.enterpriseValue.incrementalEv,
    },
    ai: {
      opportunityOverall: model.opportunityScore?.overall ?? null,
      opportunityNote: model.opportunityScore
        ? null
        : OPPORTUNITY_SCORE_NEEDS_MEASURED_REVENUE,
    },
    conversionTargets: {
      headline: model.conversionTargets.headline || null,
      unallocatedBenefit: model.conversionTargets.unallocatedBenefit,
      targets: model.conversionTargets.targets.map((t) => ({
        category: t.category,
        savingsOpportunity: t.savingsOpportunity,
        pctOfTotalBenefit: t.pctOfTotalBenefit,
        volumeSharePct: t.volumeSharePct,
      })),
    },
  }
}

export async function downloadAnalysisPdf(
  model: DashboardModel,
  assumptions: FacilityModelAssumptions,
  sourceLabel: string,
): Promise<void> {
  try {
    const res = await fetch("/api/reports/pdf", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        type: "analysis",
        payload: buildAnalysisPdfPayload(model, assumptions, sourceLabel),
      }),
    })
    if (!res.ok) {
      const msg = await res.json().catch(() => null)
      throw new Error(
        (msg as { error?: string } | null)?.error ?? `Export failed (${res.status})`,
      )
    }
    triggerDownload(
      await res.blob(),
      buildReportFilename("Current State Analysis").replace(/\.csv$/, ".pdf"),
    )
    toast.success("PDF downloaded")
  } catch (err) {
    toast.error(err instanceof Error ? err.message : "Failed to export PDF")
  }
}
