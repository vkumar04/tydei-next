import { NextResponse } from "next/server"
import { headers as getHeaders } from "next/headers"
import { getActiveSession } from "@/lib/auth/active-session"
import { prisma } from "@/lib/db"
import { primaryMembershipOf } from "@/lib/auth/membership"
import { cogRecordWhere } from "@/lib/contracts/cog-record-filter"

const EXPORT_ROW_CAP = 100_000

const CSV_HEADERS = [
  "poNumber",
  "transactionDate",
  "inventoryNumber",
  "inventoryDescription",
  "vendorName",
  "vendorItemNo",
  "manufacturerNo",
  "quantity",
  "unitCost",
  "extendedPrice",
  "contractPrice",
  "savingsAmount",
  "variancePercent",
  "matchStatus",
  "isOnContract",
  "uomMismatch",
  "savingsSuppressedReason",
  "category",
  "notes",
] as const

const csvEscape = (raw: unknown): string => {
  if (raw === null || raw === undefined) return ""
  let s = typeof raw === "string" ? raw : String(raw)
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`
  }
  return s
}

const formatDate = (d: Date | null | undefined): string => {
  if (!d) return ""
  return d.toISOString().slice(0, 10)
}

export async function GET(request: Request) {
  const session = await getActiveSession(await getHeaders())
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  const member = await prisma.member.findFirst({
    ...primaryMembershipOf(session.user.id),
    include: {
      organization: { include: { facility: true } },
    },
  })
  const facility = member?.organization?.facility
  if (!facility) {
    return NextResponse.json(
      { error: "Facility session required" },
      { status: 403 }
    )
  }

  const url = new URL(request.url)

  const where = cogRecordWhere(facility.id, {
    search: url.searchParams.get("search"),
    vendorId: url.searchParams.get("vendorId"),
    matchStatus: url.searchParams.get("matchStatus"),
    dateFrom: url.searchParams.get("dateFrom"),
    dateTo: url.searchParams.get("dateTo"),
  })

  const [records, matched] = await Promise.all([
    prisma.cOGRecord.findMany({
      where,
      include: { vendor: { select: { name: true } } },
      orderBy: { transactionDate: "desc" },
      take: EXPORT_ROW_CAP,
    }),
    prisma.cOGRecord.count({ where }),
  ])

  const lines: string[] = [CSV_HEADERS.join(",")]
  for (const r of records) {
    const row: string[] = [
      csvEscape(r.poNumber),
      csvEscape(formatDate(r.transactionDate)),
      csvEscape(r.inventoryNumber),
      csvEscape(r.inventoryDescription),
      csvEscape(r.vendor?.name ?? r.vendorName ?? ""),
      csvEscape(r.vendorItemNo),
      csvEscape(r.manufacturerNo),
      csvEscape(r.quantity),
      csvEscape(r.unitCost?.toString() ?? ""),
      csvEscape(r.extendedPrice?.toString() ?? ""),
      csvEscape(r.contractPrice?.toString() ?? ""),
      csvEscape(r.savingsAmount?.toString() ?? ""),
      csvEscape(r.variancePercent?.toString() ?? ""),
      csvEscape(r.matchStatus),
      csvEscape(r.isOnContract ? "true" : "false"),
      csvEscape(r.uomMismatch ? "true" : "false"),
      csvEscape(r.savingsSuppressedReason),
      csvEscape(r.category),
      csvEscape(r.notes),
    ]
    lines.push(row.join(","))
  }

  const csv = lines.join("\n")

  const stamp = new Date().toISOString().slice(0, 10)
  const truncated = records.length < matched
  const filename = truncated
    ? `cog-data-${stamp}-first-${records.length}-of-${matched}.csv`
    : `cog-data-${stamp}.csv`

  return new NextResponse(csv, {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "no-store",
      "X-Rows-Exported": String(records.length),
      "X-Total-Matched": String(matched),
    },
  })
}
