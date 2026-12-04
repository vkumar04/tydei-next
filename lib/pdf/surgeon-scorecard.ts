import { jsPDF } from "jspdf"
import autoTable from "jspdf-autotable"
import { prisma } from "@/lib/db"
import { addFooter, addHeader, fmtCurrency, fmtDate, getFinalY } from "./shared"
import {
  loadSurgeonScorecardReportData,
  type SurgeonScorecardReportData,
} from "./surgeon-scorecard-data"
import {
  estimatedCoverageSuffix,
  formatPricedMarginPct,
  hasEstimatedReimbursement,
  pricedCoverageLabel,
  surgeonMarginPct,
  surgeonMarginShown,
  surgeonMarginWithheldNote,
} from "@/lib/case-costing/priced-margin"

function pdfMarginPct(marginPct: number | null): string {
  return marginPct === null ? "N/A" : formatPricedMarginPct(marginPct)
}

function pdfSurgeonMarginPct(marginPct: number | null, pricedCaseCount: number): string {
  if (pricedCaseCount > 0 && !surgeonMarginShown(pricedCaseCount)) return "—"
  return pdfMarginPct(surgeonMarginPct(marginPct, pricedCaseCount))
}

function pdfSurgeonSummaryMarginPct(marginPct: number | null, pricedCaseCount: number): string {
  const value = pdfSurgeonMarginPct(marginPct, pricedCaseCount)
  const note = surgeonMarginWithheldNote(pricedCaseCount)
  return note ? `${value} (${note})` : value
}

export function surgeonScorecardSummaryRows(report: SurgeonScorecardReportData): string[][] {
  const split = report.margin.split
  const hasEstimate = hasEstimatedReimbursement(split)
  return [
    ["Total Cases", String(report.totalCases)],
    ["Total Spend", fmtCurrency(report.totalSpend)],
    ["Total Reimbursement", fmtCurrency(report.totalReimbursement)],
    ...(hasEstimate
      ? [
          ["  Contracted", fmtCurrency(split.contractedReimbursement)],
          [
            "  Estimated (other payors' rates)",
            `${fmtCurrency(report.margin.split.estimatedReimbursement)} · ${split.estimatedCaseCount} case${split.estimatedCaseCount === 1 ? "" : "s"}`,
          ],
        ]
      : []),
    ["Average Case Cost", fmtCurrency(report.avgCaseCost)],
    [
      "Priced Cases",
      `${pricedCoverageLabel(report.margin.pricedCaseCount, report.margin.caseCount)}${estimatedCoverageSuffix(report.margin.split.estimatedCaseCount)}`,
    ],
    ["Margin (priced cases)", fmtCurrency(report.margin.pricedMargin)],
    [
      "Margin % (priced cases)",
      report.surgeonName
        ? pdfSurgeonSummaryMarginPct(report.margin.marginPct, report.margin.pricedCaseCount)
        : pdfMarginPct(report.margin.marginPct),
    ],
    ...(hasEstimate
      ? [
          [
            "Margin % (contracted only)",
            report.surgeonName
              ? pdfSurgeonSummaryMarginPct(
                  report.margin.split.contractedMarginPct,
                  report.margin.pricedCaseCount,
                )
              : pdfMarginPct(report.margin.split.contractedMarginPct),
          ],
        ]
      : []),
    ["Surgeons", String(report.surgeons.length)],
  ]
}

export function surgeonScorecardTable(report: SurgeonScorecardReportData): {
  head: string[][]
  body: string[][]
} {
  const hasEstimate = hasEstimatedReimbursement(report.margin.split)
  return {
    head: [
      [
        "Surgeon",
        "Cases",
        "Priced",
        ...(hasEstimate ? ["Est."] : []),
        "Spend",
        "Reimbursement",
        ...(hasEstimate ? ["Of which est."] : []),
        "Margin (priced)",
        "Margin %",
      ],
    ],
    body: report.surgeons.map((r) => [
      r.name,
      String(r.caseCount),
      String(r.pricedCaseCount),
      ...(hasEstimate ? [String(r.estimatedCaseCount)] : []),
      fmtCurrency(r.totalSpend),
      fmtCurrency(r.totalReimbursement),
      ...(hasEstimate ? [fmtCurrency(r.estimatedReimbursement)] : []),
      r.pricedCaseCount > 0 ? fmtCurrency(r.pricedMargin) : "N/A",
      pdfSurgeonMarginPct(r.avgMarginPct, r.pricedCaseCount),
    ]),
  }
}

export async function generateSurgeonScorecard(
  facilityId: string,
  surgeonName?: string
): Promise<Uint8Array> {
  const facility = await prisma.facility.findUniqueOrThrow({
    where: { id: facilityId },
    select: { name: true },
  })

  const report = await loadSurgeonScorecardReportData(facilityId, surgeonName)

  const usageWhere: Record<string, unknown> = { facilityId }
  if (surgeonName) usageWhere.surgeonName = surgeonName

  const usages = await prisma.surgeonUsage.findMany({
    where: usageWhere,
    include: { contract: { select: { name: true } } },
    orderBy: { periodStart: "desc" },
  })

  const doc = new jsPDF()
  const title = surgeonName
    ? `Surgeon Scorecard: ${surgeonName}`
    : "Surgeon Performance Report"
  addHeader(doc, title, facility.name)

  let y = 56

  doc.setFont("helvetica", "bold")
  doc.setFontSize(12)
  doc.setTextColor(15, 23, 42)
  doc.text("Performance Summary", 14, y)
  y += 6

  autoTable(doc, {
    startY: y,
    body: surgeonScorecardSummaryRows(report),
    theme: "plain",
    styles: { fontSize: 9, cellPadding: 3 },
    columnStyles: {
      0: { fontStyle: "bold", cellWidth: 50, textColor: [100, 100, 100] },
      1: { cellWidth: 60 },
    },
    margin: { left: 14 },
  })

  y = getFinalY(doc, y)
  y += 10

  if (y > 240) {
    doc.addPage()
    y = 20
  }

  doc.setFont("helvetica", "bold")
  doc.setFontSize(12)
  doc.setTextColor(15, 23, 42)
  doc.text("Surgeon Breakdown", 14, y)
  y += 6

  const { head: surgeonHeaders, body: surgeonRows } = surgeonScorecardTable(report)

  autoTable(doc, {
    startY: y,
    head: surgeonHeaders,
    body: surgeonRows,
    theme: "striped",
    styles: { fontSize: 8, cellPadding: 2 },
    headStyles: { fillColor: [15, 23, 42], textColor: [255, 255, 255] },
    margin: { left: 14 },
  })

  if (usages.length > 0) {
    y = getFinalY(doc, y)
    y += 10

    if (y > 230) {
      doc.addPage()
      y = 20
    }

    doc.setFont("helvetica", "bold")
    doc.setFontSize(12)
    doc.setTextColor(15, 23, 42)
    doc.text("Contract Compliance", 14, y)
    y += 6

    const usageHeaders = [["Surgeon", "Contract", "Period", "Usage Amount", "Cases", "Compliance"]]
    const usageRows = usages.map((u) => [
      u.surgeonName ?? "Unknown",
      u.contract?.name ?? "N/A",
      `${fmtDate(u.periodStart)} - ${fmtDate(u.periodEnd)}`,
      fmtCurrency(Number(u.usageAmount)),
      String(u.caseCount),
      `${Number(u.complianceRate).toFixed(1)}%`,
    ])

    autoTable(doc, {
      startY: y,
      head: usageHeaders,
      body: usageRows,
      theme: "striped",
      styles: { fontSize: 8, cellPadding: 2 },
      headStyles: { fillColor: [15, 23, 42], textColor: [255, 255, 255] },
      margin: { left: 14 },
    })
  }

  addFooter(doc)
  return new Uint8Array(doc.output("arraybuffer"))
}
