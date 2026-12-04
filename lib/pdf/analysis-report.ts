import { jsPDF } from "jspdf"
import autoTable from "jspdf-autotable"
import { formatCompactCurrency } from "@/lib/formatting"
import { fmtCurrency, getFinalY, toBytes } from "./shared"
import {
  estimatedCoverageSuffix,
  formatPricedMarginPct,
  pricedCoverageLabel,
} from "@/lib/case-costing/priced-margin"
import { contractedMarginNote } from "@/lib/case-costing/reimbursement-display"

export interface AnalysisReportAssumptions {
  netRevenue: number
  currentVendorSpend: number
  annualCaseVolume: number
  ebitdaMarginPct: number
  dcfPctOfEbitda: number
  discountRatePct: number
  cashFlowGrowthPct: number
  terminalGrowthPct: number
  dcfProjectionYears: number
}

export interface AnalysisReportPayload {
  sourceLabel: string
  narrative: string
  current: {
    vendorSpend: number
    netRevenue: number
    ebitda: number
    dcf: number
    dcfExplicit: number
    dcfTerminalValue: number
  }
  impact: {
    annualSupplySavings: number
    impactToEbitda: number
    impactToMarginPoints: number
    impactToDistributableCashFlow: number
    impactPerCase: number
  }
  assumptions: AnalysisReportAssumptions
  categoryAsp: { category: string; spend: number; asp: number; share: number }[]
  vendorShare: { vendor: string; spend: number; share: number }[]
  supplySpend: { category: string; spend: number; share: number }[]
  categoryImpact: {
    category: string
    cases: number
    annualImpact: number
    impactPerCase: number
    marginPct: number
    newMarginPct: number
  }[]
  margin: {
    measuredPct: number | null
    contractedPct: number | null
    usedPct: number
    isAssumed: boolean
    pricedCaseCount: number
    estimatedCaseCount: number
    caseCount: number
  }
  enterpriseValue: {
    scenario: string
    multiple: number
    currentEv: number
    futureEv: number
    incrementalEv: number
  }
  ai: {
    opportunityOverall: number
  }
  conversionTargets: {
    headline: string | null
    unallocatedBenefit: number
    targets: {
      category: string
      savingsOpportunity: number
      pctOfTotalBenefit: number
      volumeSharePct: number
    }[]
  }
}

const EV_MODELED_LABEL =
  "Modeled estimate at 12x EBITDA, from the assumptions above"
const ASSUMED_MARGIN_LABEL = "Assumed margin (default 70%, not from your data)"
const CONVERSION_TARGETS_LABEL = "Savings allocated by spend share (estimate)"

const usdCompact = (n: number) => formatCompactCurrency(n, { kDecimals: 1 })
const pct1 = (n: number) => `${n.toFixed(1)}%`
const pctFromFraction = (fraction: number, decimals = 2) =>
  `${(fraction * 100).toFixed(decimals)}%`

export function generateAnalysisReportPDF(
  payload: AnalysisReportPayload,
): Uint8Array {
  const { current, impact, assumptions } = payload
  const doc = new jsPDF({ unit: "pt", format: "letter" })
  const margin = 40
  let y = margin

  doc.setFontSize(18)
  doc.text("Current State Analysis", margin, y)
  y += 18
  doc.setFontSize(10)
  doc.setTextColor(120)
  doc.text(
    `Administrator / CFO view · ${payload.sourceLabel} · ${new Date().toLocaleDateString("en-US")}`,
    margin,
    y,
  )
  doc.setTextColor(0)
  y += 18

  doc.setFontSize(10)
  const narrativeLines = doc.splitTextToSize(payload.narrative, 515) as string[]
  doc.text(narrativeLines, margin, y)
  y += narrativeLines.length * 13 + 8

  const afterTable = (fallback: number) => getFinalY(doc, fallback + 20)

  autoTable(doc, {
    startY: y,
    head: [["Current Vendor Spend", "Net Revenue", "EBITDA", "DCF (EV)"]],
    body: [
      [
        usdCompact(current.vendorSpend),
        usdCompact(current.netRevenue),
        usdCompact(current.ebitda),
        usdCompact(current.dcf),
      ],
    ],
    theme: "grid",
    headStyles: { fillColor: [30, 41, 59] },
  })
  y = afterTable(y)

  const section = (title: string, head: string[][], body: string[][]) => {
    doc.setFontSize(12)
    doc.text(title, margin, y + 6)
    autoTable(doc, {
      startY: y + 12,
      head,
      body,
      theme: "striped",
      styles: { fontSize: 9 },
      headStyles: { fillColor: [30, 41, 59] },
    })
    y = afterTable(y)
  }

  section(
    "Enterprise Value (DCF) breakdown",
    [["Component", "Value"]],
    [
      ["Explicit window PV", usdCompact(current.dcfExplicit)],
      ["Terminal value PV", usdCompact(current.dcfTerminalValue)],
      ["Enterprise value (total)", usdCompact(current.dcf)],
    ],
  )

  section(
    "Financial Assumptions",
    [["Assumption", "Value"]],
    [
      ["Net revenue", usdCompact(assumptions.netRevenue)],
      ["Current vendor spend", usdCompact(assumptions.currentVendorSpend)],
      ["Annual case volume", assumptions.annualCaseVolume.toLocaleString("en-US")],
      ["EBITDA margin", pct1(assumptions.ebitdaMarginPct * 100)],
      ["Distributable cash flow % of EBITDA", pct1(assumptions.dcfPctOfEbitda * 100)],
      ["Discount rate", pct1(assumptions.discountRatePct * 100)],
      ["Cash flow growth", pct1(assumptions.cashFlowGrowthPct * 100)],
      ["Terminal growth", pct1(assumptions.terminalGrowthPct * 100)],
      ["DCF projection years", String(assumptions.dcfProjectionYears)],
      ...marginRows(payload.margin),
    ],
  )

  section(
    "Category Spend & ASP",
    [["Category", "Spend", "ASP", "Share"]],
    payload.categoryAsp.map((c) => [
      c.category,
      usdCompact(c.spend),
      fmtCurrency(c.asp),
      pctFromFraction(c.share),
    ]),
  )

  section(
    "Vendor share of facility spend",
    [["Vendor", "Spend", "Share of Facility Spend"]],
    payload.vendorShare.map((v) => [
      v.vendor,
      usdCompact(v.spend),
      pctFromFraction(v.share),
    ]),
  )

  section(
    "Supply spend by category",
    [["Category", "Supply Spend", "Share of Spend"]],
    payload.supplySpend.map((c) => [
      c.category,
      usdCompact(c.spend),
      pctFromFraction(c.share),
    ]),
  )

  section(
    "Individual Impact by Category",
    [
      [
        "Category",
        "Cases",
        "Annual Impact",
        "Impact / Case",
        payload.margin.isAssumed ? "Assumed Margin %" : "Case Margin %",
        "New Margin %",
      ],
    ],
    payload.categoryImpact.map((c) => [
      c.category,
      c.cases.toLocaleString("en-US"),
      usdCompact(c.annualImpact),
      fmtCurrency(c.impactPerCase),
      pct1(c.marginPct * 100),
      pct1(c.newMarginPct * 100),
    ]),
  )

  section(
    "Prospective Impact Engine",
    [["Metric", "Value"]],
    [
      ["Negotiated annual savings", usdCompact(impact.annualSupplySavings)],
      ["Impact to EBITDA", usdCompact(impact.impactToEbitda)],
      ["Impact to margin", `+${impact.impactToMarginPoints.toFixed(2)} pts`],
      ["Impact to distributable cash flow", usdCompact(impact.impactToDistributableCashFlow)],
      ["$ impact per case", fmtCurrency(impact.impactPerCase)],
    ],
  )

  const ev = payload.enterpriseValue
  section(
    "Enterprise Value Impact",
    [["Basis", "Multiple", "Current EV", "Future EV", "Incremental EV"]],
    [
      [
        EV_MODELED_LABEL,
        `${ev.multiple}x`,
        usdCompact(ev.currentEv),
        usdCompact(ev.futureEv),
        usdCompact(ev.incrementalEv),
      ],
    ],
  )

  section(
    "AI Prospective Impact Engine",
    [["Surface", "Result"]],
    [["Opportunity Score", `${payload.ai.opportunityOverall} / 100 (Modeled score)`]],
  )

  section(
    `Conversion Targets: ${CONVERSION_TARGETS_LABEL}`,
    [["Category", "Savings", "% of Benefit", "Behavior Change"]],
    payload.conversionTargets.targets.map((t) => [
      t.category,
      usdCompact(t.savingsOpportunity),
      pct1(t.pctOfTotalBenefit * 100),
      pct1(t.volumeSharePct * 100),
    ]),
  )
  if (payload.conversionTargets.unallocatedBenefit > 0) {
    doc.setFontSize(9)
    doc.setTextColor(120)
    doc.text(
      `Not recommended: ${usdCompact(payload.conversionTargets.unallocatedBenefit)} of the modeled saving falls on uncategorized spend.`,
      margin,
      y + 4,
    )
    doc.setTextColor(0)
    y += 16
  }
  if (payload.conversionTargets.headline) {
    doc.setFontSize(9)
    doc.setTextColor(120)
    const headlineLines = doc.splitTextToSize(
      payload.conversionTargets.headline,
      515,
    ) as string[]
    doc.text(headlineLines, margin, y + 4)
    doc.setTextColor(0)
    y += headlineLines.length * 11 + 10
  }

  return toBytes(doc)
}

function marginRows(m: AnalysisReportPayload["margin"]): string[][] {
  const measured = formatPricedMarginPct(
    m.measuredPct === null ? null : m.measuredPct * 100,
  )
  const note = contractedMarginNote({
    contractedMarginPct: m.contractedPct === null ? null : m.contractedPct * 100,
    estimatedCaseCount: m.estimatedCaseCount,
  })
  const coverage = `${pricedCoverageLabel(m.pricedCaseCount, m.caseCount)}${estimatedCoverageSuffix(
    m.estimatedCaseCount,
  )}${note ? ` · ${note}` : ""}`
  const rows = [["Facility case margin", `${measured} (${coverage})`]]
  if (m.isAssumed) rows.push([ASSUMED_MARGIN_LABEL, pct1(m.usedPct * 100)])
  return rows
}
