import { jsPDF } from "jspdf"
import autoTable from "jspdf-autotable"
import { prisma } from "@/lib/db"
import { addFooter, addHeader, fmtCurrency, fmtDate, getFinalY } from "./shared"

export async function generateSurgeonScorecard(
  facilityId: string,
  surgeonName?: string
): Promise<Uint8Array> {
  const facility = await prisma.facility.findUniqueOrThrow({
    where: { id: facilityId },
    select: { name: true },
  })

  const caseWhere: Record<string, unknown> = { facilityId }
  if (surgeonName) caseWhere.surgeonName = surgeonName

  const [caseTotals, perSurgeon] = await Promise.all([
    prisma.case.aggregate({
      where: caseWhere,
      _count: { _all: true },
      _sum: { totalSpend: true, totalReimbursement: true, margin: true },
    }),
    prisma.case.groupBy({
      by: ["surgeonName"],
      where: caseWhere,
      _count: { _all: true },
      _sum: { totalSpend: true, totalReimbursement: true, margin: true },
    }),
  ])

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

  const totalCases = caseTotals._count._all
  const totalSpend = Number(caseTotals._sum.totalSpend ?? 0)
  const totalReimbursement = Number(caseTotals._sum.totalReimbursement ?? 0)
  const totalMargin = Number(caseTotals._sum.margin ?? 0)
  const avgCaseCost = totalCases > 0 ? totalSpend / totalCases : 0
  const marginPct = totalReimbursement > 0 ? (totalMargin / totalReimbursement) * 100 : 0

  autoTable(doc, {
    startY: y,
    body: [
      ["Total Cases", String(totalCases)],
      ["Total Spend", fmtCurrency(totalSpend)],
      ["Total Reimbursement", fmtCurrency(totalReimbursement)],
      ["Total Margin", fmtCurrency(totalMargin)],
      ["Average Case Cost", fmtCurrency(avgCaseCost)],
      ["Margin %", `${marginPct.toFixed(1)}%`],
      ["Surgeons", String(perSurgeon.length)],
    ],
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

  const surgeonHeaders = [["Surgeon", "Cases", "Spend", "Reimbursement", "Margin", "Margin %"]]
  const surgeonRows = perSurgeon
    .map((g) => {
      const spend = Number(g._sum.totalSpend ?? 0)
      const reimbursement = Number(g._sum.totalReimbursement ?? 0)
      const margin = Number(g._sum.margin ?? 0)
      return {
        name: g.surgeonName ?? "Unknown",
        count: g._count._all,
        spend,
        reimbursement,
        margin,
        mPct:
          reimbursement > 0
            ? ((margin / reimbursement) * 100).toFixed(1) + "%"
            : "N/A",
      }
    })
    .sort((a, b) => b.spend - a.spend)
    .map((r) => [
      r.name,
      String(r.count),
      fmtCurrency(r.spend),
      fmtCurrency(r.reimbursement),
      fmtCurrency(r.margin),
      r.mPct,
    ])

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
