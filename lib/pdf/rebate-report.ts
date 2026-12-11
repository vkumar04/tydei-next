import {
  presentOutstanding,
  sumOutstandingRebates,
} from "@/lib/contracts/rebate-outstanding"
import { jsPDF } from "jspdf"
import autoTable from "jspdf-autotable"
import { prisma } from "@/lib/db"
import { sumCollectedOnRebatesEarnedInWindow } from "@/lib/contracts/rebate-collected-filter"
import {
  isRebateEarnedInWindow,
  sumEarnedRebatesInWindow,
} from "@/lib/contracts/rebate-earned-filter"
import { reportEarnedWindow } from "@/lib/reports/report-data-core"
import { engineEligibleContractWhere } from "@/lib/contracts/lifecycle-status"
import { addFooter, addHeader, fmtCurrency, fmtDate, getFinalY } from "./shared"

export async function generateRebateReport(
  facilityId: string,
  dateRange: { from: string; to: string },
  now: Date = new Date(),
): Promise<Uint8Array> {
  const { rangeStart, asOf } = reportEarnedWindow(
    new Date(dateRange.from),
    new Date(dateRange.to),
    now,
  )
  const facility = await prisma.facility.findUniqueOrThrow({
    where: { id: facilityId },
    select: { name: true },
  })

  const loaded = await prisma.rebate.findMany({
    where: {
      facilityId,
      payPeriodEnd: { gte: rangeStart, lte: asOf },
      contract: engineEligibleContractWhere(),
    },
    include: {
      contract: {
        select: { name: true, vendor: { select: { name: true } } },
      },
    },
    orderBy: { payPeriodStart: "asc" },
  })
  const rebates = loaded.filter((r) => isRebateEarnedInWindow(r, rangeStart, asOf))

  const doc = new jsPDF()
  addHeader(
    doc,
    `Rebate Summary: ${facility.name}`,
    `${fmtDate(dateRange.from)} - ${fmtDate(dateRange.to)}`
  )

  let y = 56
  const totalEarned = sumEarnedRebatesInWindow(rebates, rangeStart, asOf)
  const totalCollected = sumCollectedOnRebatesEarnedInWindow(rebates, rangeStart, asOf)
  const totalUnearned = rebates.reduce((s, r) => s + Number(r.rebateUnearned), 0)
  const outstanding = presentOutstanding(sumOutstandingRebates(rebates, asOf))

  doc.setFont("helvetica", "bold")
  doc.setFontSize(12)
  doc.setTextColor(15, 23, 42)
  doc.text("Overview", 14, y)
  y += 6

  autoTable(doc, {
    startY: y,
    body: [
      ["Rebates Earned in Range", fmtCurrency(totalEarned)],
      ["Collected on Earned", fmtCurrency(totalCollected)],
      [
        outstanding.kind === "credit" ? outstanding.label : "Outstanding",
        fmtCurrency(outstanding.magnitude),
      ],
      ["Unearned Rebate", fmtCurrency(totalUnearned)],
      ["Number of Rebate Records", String(rebates.length)],
    ],
    theme: "plain",
    tableWidth: 120,
    styles: { fontSize: 9, cellPadding: 3 },
    columnStyles: {
      0: { fontStyle: "bold", cellWidth: 60, textColor: [100, 100, 100] },
      1: { cellWidth: 60 },
    },
    margin: { left: 14 },
  })

  y = getFinalY(doc, y)
  y += 10

  doc.setFont("helvetica", "bold")
  doc.setFontSize(12)
  doc.setTextColor(15, 23, 42)
  doc.text("Rebate Details", 14, y)
  y += 6

  if (rebates.length > 0) {
    const headers = [["Contract", "Vendor", "Period", "Earned", "Collected", "Collection Date"]]
    const rows = rebates.map((r) => [
      r.contract.name,
      r.contract.vendor.name,
      `${fmtDate(r.payPeriodStart)} - ${fmtDate(r.payPeriodEnd)}`,
      fmtCurrency(Number(r.rebateEarned)),
      fmtCurrency(Number(r.rebateCollected)),
      r.collectionDate ? fmtDate(r.collectionDate) : "Pending",
    ])

    autoTable(doc, {
      startY: y,
      head: headers,
      body: rows,
      theme: "striped",
      styles: { fontSize: 8, cellPadding: 2 },
      headStyles: { fillColor: [15, 23, 42], textColor: [255, 255, 255] },
      margin: { left: 14 },
    })
  } else {
    doc.setFont("helvetica", "normal")
    doc.setFontSize(10)
    doc.setTextColor(150, 150, 150)
    doc.text("No rebate records found for this period.", 14, y)
  }

  addFooter(doc)
  return new Uint8Array(doc.output("arraybuffer"))
}
