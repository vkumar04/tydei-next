import { jsPDF } from "jspdf"
import autoTable from "jspdf-autotable"
import {
  addFooter,
  addHeader,
  fmtCurrency,
  fmtDate,
  getFinalY,
  toBytes,
} from "./shared"
import { displayContractNumber } from "@/lib/contracts/contract-number"
import { contractTypeLabel } from "@/lib/reports/labels"

export type ReportPerfType =
  | "usage"
  | "service"
  | "capital"
  | "tie_in"
  | "grouped"
  | "pricing_only"

interface ReportPerfPeriod {
  periodStart: string
  periodEnd: string
  totalSpend: number
  rebateEarned: number
  rebateCollected: number
  tierAchieved: number | null
}

interface ReportPerfContract {
  id: string
  name: string
  contractNumber: string | null
  vendor: string
  vendorId?: string
  contractType: string
  effectiveDate: string
  expirationDate: string
  totalValue: number
  rebateEarnedCanonical: number
  rebateCollectedCanonical: number
  marginCanonical: number
  periods: ReportPerfPeriod[]
}

export interface ReportPerformanceInput {
  entityName: string
  reportType: ReportPerfType
  dateFrom: string
  dateTo: string
  contracts: ReportPerfContract[]
}

const REPORT_TYPE_LABEL: Record<ReportPerfType, string> = {
  usage: "Usage Contract Performance",
  service: "Service Contract Performance",
  capital: "Capital Contract Performance",
  tie_in: "Tie-In Contract Performance",
  grouped: "Grouped Contract Performance",
  pricing_only: "Pricing-Only Contract Performance",
}

function periodColumnsFor(
  type: ReportPerfType,
): { header: string; value: (p: ReportPerfPeriod) => string; align?: "right" }[] {
  const money = (n: number) => fmtCurrency(n)
  const spend = { header: "Spend", value: (p: ReportPerfPeriod) => money(p.totalSpend), align: "right" as const }
  const earned = {
    header: "Rebate Earned",
    value: (p: ReportPerfPeriod) => money(p.rebateEarned),
    align: "right" as const,
  }
  const collected = {
    header: "Collected on Earned",
    value: (p: ReportPerfPeriod) => money(p.rebateCollected),
    align: "right" as const,
  }
  if (type === "grouped") return [spend, earned]
  if (type === "pricing_only") return [spend]
  return [spend, earned, collected]
}

export function sumReportPeriods(periods: readonly ReportPerfPeriod[]) {
  const sum = (pick: (p: ReportPerfPeriod) => number) =>
    periods.reduce((s, p) => s + pick(p), 0)
  return {
    totalSpend: sum((p) => p.totalSpend),
    rebateEarned: sum((p) => p.rebateEarned),
    rebateCollected: sum((p) => p.rebateCollected),
  }
}

function reportPeriodTotalsByHeader(
  periods: readonly ReportPerfPeriod[],
): Record<string, string> {
  const t = sumReportPeriods(periods)
  return {
    Spend: fmtCurrency(t.totalSpend),
    "Rebate Earned": fmtCurrency(t.rebateEarned),
    "Collected on Earned": fmtCurrency(t.rebateCollected),
  }
}

export function generateReportPerformancePDF(
  input: ReportPerformanceInput,
): Uint8Array {
  const { entityName, reportType, dateFrom, dateTo, contracts } = input
  const doc = new jsPDF({ orientation: "landscape" })
  addHeader(
    doc,
    "Contract Performance Details",
    `${entityName} — ${REPORT_TYPE_LABEL[reportType]}  ·  ${fmtDate(dateFrom)} to ${fmtDate(dateTo)}`,
  )

  let y = 56

  if (contracts.length === 0) {
    doc.setFont("helvetica", "normal")
    doc.setFontSize(11)
    doc.setTextColor(120, 120, 120)
    doc.text("No contracts in this category for the selected range.", 14, y)
    addFooter(doc)
    return toBytes(doc)
  }

  const cols = periodColumnsFor(reportType)

  contracts.forEach((c, idx) => {
    if (idx > 0) {
      doc.addPage()
      y = 20
    } else if (y > 230) {
      doc.addPage()
      y = 20
    }

    doc.setFont("helvetica", "bold")
    doc.setFontSize(12)
    doc.setTextColor(15, 23, 42)
    doc.text(c.name, 14, y)
    y += 6

    autoTable(doc, {
      startY: y,
      body: [
        ["Contract Number", displayContractNumber(c) ?? "—"],
        ["Vendor", c.vendor],
        ["Type", contractTypeLabel(c.contractType)],
        ["Effective", fmtDate(c.effectiveDate)],
        ["Expiration", fmtDate(c.expirationDate)],
        ["Contract Total", fmtCurrency(c.totalValue)],
        ["Contract Margin", fmtCurrency(c.marginCanonical)],
      ],
      theme: "plain",
      tableWidth: 165,
      styles: { fontSize: 9, cellPadding: 1.5 },
      columnStyles: {
        0: { fontStyle: "bold", cellWidth: 45, textColor: [100, 100, 100] },
        1: { cellWidth: 120 },
      },
      margin: { left: 14 },
    })

    y = getFinalY(doc, y) + 8

    const head = [["Period", ...cols.map((col) => col.header)]]
    const body = c.periods.map((p) => [
      `${fmtDate(p.periodStart)} - ${fmtDate(p.periodEnd)}`,
      ...cols.map((col) => col.value(p)),
    ])

    const totalsByHeader = reportPeriodTotalsByHeader(c.periods)
    body.push(["TOTAL", ...cols.map((col) => totalsByHeader[col.header] ?? "")])

    autoTable(doc, {
      startY: y,
      head,
      body,
      theme: "striped",
      styles: { fontSize: 8, cellPadding: 2 },
      headStyles: { fillColor: [15, 23, 42], textColor: [255, 255, 255] },
      columnStyles: cols.reduce<Record<number, { halign: "right" }>>(
        (acc, col, i) => {
          if (col.align === "right") acc[i + 1] = { halign: "right" }
          return acc
        },
        {},
      ),
      margin: { left: 14 },
      didParseCell: (data) => {
        if (data.row.index === body.length - 1 && data.section === "body") {
          data.cell.styles.fontStyle = "bold"
          data.cell.styles.fillColor = [240, 240, 240]
        }
      },
    })

    y = getFinalY(doc, y)
  })

  addFooter(doc)
  return toBytes(doc)
}
