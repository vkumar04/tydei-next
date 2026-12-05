import { clientErrorMessage } from "@/lib/action-result"
import { toast } from "sonner"
import { toCSV, buildReportFilename } from "@/lib/reports/csv-export"
import { formatPercent } from "@/lib/formatting"
import type { OpportunityReportPayload } from "@/lib/pdf"
import {
  buildOpportunityNarrative,
  buildFacilityProposalNarrative,
  facilityProposedPrice,
} from "@/lib/prospective-analysis/opportunity-narrative"
import type { OpportunityEngineResult } from "@/lib/prospective-analysis/opportunity-engine"
import type { VendorOpportunityScore } from "@/lib/prospective-analysis/vendor-opportunity-score"

export interface OpportunityScenarioMeta {
  division: string
  facility: string
  priceChangePct: number
  targetShare: number
  expectedVolumeGrowthPct: number
}

export type OpportunityReportAudience = "internal" | "facility"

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

const pct = (n: number) => formatPercent(n * 100)

export function facilityProposalTable(constructs: ExportDealConstruct[]): {
  head: string[]
  rows: string[][]
  summary: [string, string][]
} {
  const usdFull = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`
  const rows = constructs.map((c) => {
    const proposed = facilityProposedPrice(c)
    const savings = (c.current - proposed) * c.annualVolume
    return [
      c.productName,
      c.category || "—",
      c.current > 0 ? usdFull(c.current) : "—",
      proposed > 0 ? usdFull(proposed) : "—",
      c.annualVolume.toLocaleString("en-US"),
      `${c.rebatePercent}%`,
      c.current > 0 && proposed > 0 ? usdFull(savings) : "—",
    ]
  })
  const currentSpend = constructs.reduce(
    (s, c) => s + Math.max(0, c.current) * Math.max(0, c.annualVolume),
    0,
  )
  const proposedSpend = constructs.reduce(
    (s, c) =>
      s + Math.max(0, facilityProposedPrice(c)) * Math.max(0, c.annualVolume),
    0,
  )
  const rebateValue = constructs.reduce(
    (s, c) =>
      s +
      Math.max(0, facilityProposedPrice(c)) *
        Math.max(0, c.annualVolume) *
        (Math.max(0, c.rebatePercent) / 100),
    0,
  )
  const summary: [string, string][] = [
    ["Current annual spend (these products)", usdFull(currentSpend)],
    ["Proposed annual spend", usdFull(proposedSpend)],
    [
      "Estimated annual savings",
      currentSpend > 0 ? usdFull(currentSpend - proposedSpend) : "—",
    ],
    ["Estimated annual rebate value", usdFull(rebateValue)],
  ]
  return {
    head: [
      "Product",
      "Category",
      "Current price",
      "Proposed price",
      "Annual volume",
      "Rebate %",
      "Annual savings",
    ],
    rows,
    summary,
  }
}

function downloadFacilityProposalCsv(
  scenario: OpportunityScenarioMeta,
  constructs: ExportDealConstruct[],
): void {
  const narrative = buildFacilityProposalNarrative({ scenario, constructs })
  const table = facilityProposalTable(constructs)
  const csv = [
    "Narrative",
    toCSV({
      columns: [{ key: "narrative", label: "Narrative" }],
      rows: narrative.map((paragraph) => ({ narrative: paragraph })),
    }),
    "",
    "Proposed Pricing — by product",
    toCSV({
      columns: table.head.map((label, i) => ({ key: `c${i}`, label })),
      rows: table.rows.map((r) =>
        Object.fromEntries(r.map((v, i) => [`c${i}`, v])),
      ),
    }),
    "",
    "Summary",
    toCSV({
      columns: [
        { key: "metric", label: "Metric" },
        { key: "value", label: "Value" },
      ],
      rows: [
        ...table.summary.map(([metric, value]) => ({ metric, value })),
        {
          metric: "Category commitment",
          value: pct(scenario.targetShare),
        },
        {
          metric: "Expected volume growth",
          value: pct(scenario.expectedVolumeGrowthPct),
        },
      ],
    }),
  ].join("\n")

  triggerDownload(
    new Blob([csv], { type: "text/csv;charset=utf-8" }),
    buildReportFilename("Supply Partnership Proposal"),
  )
}

export interface ExportDealConstruct {
  productName: string
  category?: string
  current: number
  floor: number
  target: number
  ask: number
  annualVolume: number
  rebatePercent: number
}

export function opportunityOutcomeRows(
  engine: OpportunityEngineResult,
  score: VendorOpportunityScore,
): [string, string | number][] {
  return [
    ["Win probability", pct(engine.winProbability)],
    ["Incremental revenue", engine.incrementalRevenue],
    ["Current revenue", engine.currentRevenue],
    ["Target revenue", engine.targetRevenue],
    ["Net unit impact", Math.round(engine.netUnitImpact)],
    ["Territory recurring revenue", engine.territoryRecurringRevenue],
    ["Capital / robotic revenue", engine.capitalRoboticRevenue],
    ["Opportunity score", `${score.overall} / 100`],
    ["Risk level", score.winProbability.riskLevel],
    ["Recommended action", score.winProbability.recommendedAction],
  ]
}

export function buildOpportunityCsv(
  engine: OpportunityEngineResult,
  score: VendorOpportunityScore,
  scenario: OpportunityScenarioMeta,
  constructs?: ExportDealConstruct[],
): string {
  const narrativeCsv = toCSV({
    columns: [{ key: "narrative", label: "Narrative" }],
    rows: buildOpportunityNarrative({
      scenario,
      engine,
      score,
      constructs,
    }).map((paragraph) => ({ narrative: paragraph })),
  })

  const outputs = toCSV({
    columns: [
      { key: "metric", label: "Metric" },
      { key: "value", label: "Value" },
    ],
    rows: [
      { metric: "Division", value: scenario.division },
      { metric: "Facility", value: scenario.facility },
      { metric: "Price change vs ASP", value: pct(scenario.priceChangePct) },
      { metric: "Target market share", value: pct(scenario.targetShare) },
      {
        metric: "Expected volume growth",
        value: pct(scenario.expectedVolumeGrowthPct),
      },
      ...opportunityOutcomeRows(engine, score).map(([metric, value]) => ({
        metric,
        value,
      })),
    ],
  })

  const dims = toCSV({
    columns: [
      { key: "group", label: "Group" },
      { key: "label", label: "Dimension" },
      { key: "weight", label: "Weight" },
      { key: "scoreVal", label: "Score" },
    ],
    rows: [
      ...score.financial.map((d) => ({
        group: "Financial",
        label: d.label,
        weight: d.weight,
        scoreVal: Math.round(d.score),
      })),
      ...score.strategic.map((d) => ({
        group: "Strategic",
        label: d.label,
        weight: d.weight,
        scoreVal: Math.round(d.score),
      })),
    ],
  })

  const constructBlock =
    constructs && constructs.length > 0
      ? [
          "Proposed Deal — by product",
          toCSV({
            columns: [
              { key: "productName", label: "Product" },
              { key: "category", label: "Category" },
              { key: "current", label: "Current" },
              { key: "floor", label: "Floor" },
              { key: "target", label: "Target" },
              { key: "ask", label: "Ask" },
              { key: "annualVolume", label: "Volume" },
              { key: "rebatePercent", label: "Rebate %" },
            ],
            rows: constructs.map((c) => ({ ...c })),
          }),
          "",
        ]
      : []

  return [
    "Narrative",
    narrativeCsv,
    "",
    ...constructBlock,
    "Opportunity Engine — Deal Scenario",
    outputs,
    "",
    "Vendor Opportunity Score",
    dims,
    "",
    `Recommended Offer (target ${score.recommendedOffer.targetConversionPct}% conversion)`,
    score.recommendedOffer.items
      .map((i) => `,${i.replace(/,/g, ";")}`)
      .join("\n"),
  ].join("\n")
}

export function downloadOpportunityCsv(
  engine: OpportunityEngineResult,
  score: VendorOpportunityScore,
  scenario: OpportunityScenarioMeta,
  constructs?: ExportDealConstruct[],
  audience: OpportunityReportAudience = "internal",
): void {
  if (audience === "facility") {
    downloadFacilityProposalCsv(scenario, constructs ?? [])
    return
  }
  triggerDownload(
    new Blob([buildOpportunityCsv(engine, score, scenario, constructs)], {
      type: "text/csv;charset=utf-8",
    }),
    buildReportFilename("Opportunity Engine Scenario"),
  )
}

function pdfEngine(
  engine: OpportunityEngineResult,
): OpportunityReportPayload["engine"] {
  return {
    winProbability: engine.winProbability,
    incrementalRevenue: engine.incrementalRevenue,
    currentRevenue: engine.currentRevenue,
    targetRevenue: engine.targetRevenue,
    netUnitImpact: engine.netUnitImpact,
    territoryRecurringRevenue: engine.territoryRecurringRevenue,
    capitalRoboticRevenue: engine.capitalRoboticRevenue,
  }
}

function pdfScore(
  score: VendorOpportunityScore,
): OpportunityReportPayload["score"] {
  return {
    overall: score.overall,
    winProbability: {
      probability: score.winProbability.probability,
      riskLevel: score.winProbability.riskLevel,
      recommendedAction: score.winProbability.recommendedAction,
    },
    recommendedOffer: {
      targetConversionPct: score.recommendedOffer.targetConversionPct,
      items: [...score.recommendedOffer.items],
    },
  }
}

export function buildOpportunityPdfPayload(
  engine: OpportunityEngineResult,
  score: VendorOpportunityScore,
  scenario: OpportunityScenarioMeta,
  constructs?: ExportDealConstruct[],
  audience: OpportunityReportAudience = "internal",
): OpportunityReportPayload {
  const scenarioPayload = {
    division: scenario.division,
    facility: scenario.facility,
    priceChangePct: scenario.priceChangePct,
    targetShare: scenario.targetShare,
    expectedVolumeGrowthPct: scenario.expectedVolumeGrowthPct,
  }
  if (audience === "facility") {
    const table = facilityProposalTable(constructs ?? [])
    return {
      audience: "facility",
      narrative: buildFacilityProposalNarrative({
        scenario,
        constructs,
      }),
      proposal: {
        head: table.head,
        rows: table.rows,
        summary: [
          ...table.summary,
          ["Category commitment", pct(scenario.targetShare)],
          ["Expected volume growth", pct(scenario.expectedVolumeGrowthPct)],
        ],
      },
      scenario: scenarioPayload,
      engine: pdfEngine(engine),
      score: pdfScore(score),
      constructs: [],
    }
  }
  return {
    audience: "internal",
    narrative: buildOpportunityNarrative({
      scenario,
      engine,
      score,
      constructs,
    }),
    scenario: scenarioPayload,
    engine: pdfEngine(engine),
    score: pdfScore(score),
    constructs: (constructs ?? []).map((c) => ({
      productName: c.productName,
      category: c.category,
      current: c.current,
      floor: c.floor,
      target: c.target,
      ask: c.ask,
      annualVolume: c.annualVolume,
      rebatePercent: c.rebatePercent,
    })),
  }
}

export async function downloadOpportunityPdf(
  engine: OpportunityEngineResult,
  score: VendorOpportunityScore,
  scenario: OpportunityScenarioMeta,
  constructs?: ExportDealConstruct[],
  audience: OpportunityReportAudience = "internal",
): Promise<void> {
  try {
    const res = await fetch("/api/reports/pdf", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        type: "opportunity",
        payload: buildOpportunityPdfPayload(
          engine,
          score,
          scenario,
          constructs,
          audience,
        ),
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
      buildReportFilename(
        audience === "facility"
          ? "Supply Partnership Proposal"
          : "Opportunity Engine Scenario",
      ).replace(/\.csv$/, ".pdf"),
    )
    toast.success("PDF downloaded")
  } catch (err) {
    toast.error(clientErrorMessage(err, "Failed to export PDF"))
  }
}
