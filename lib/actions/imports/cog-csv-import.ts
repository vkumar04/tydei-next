"use server"

import { revalidatePath } from "next/cache"
import { requireFacility } from "@/lib/actions/auth"
import { logAudit } from "@/lib/audit"
import { bulkImportCOGRecords } from "@/lib/actions/cog-import"
import { parseCSV, parseMoney, parseDate, mapColumnsWithAI, get } from "./shared"

type COGImportResult = {
  imported: number
  overwritten: number
  skipped: number
  errors: number
  matched?: number
  unmatched?: number
  onContractRate?: number
}

export async function ingestCOGRecordsCSV(
  csvText: string,
  fileName?: string,
): Promise<COGImportResult> {
  const rows = parseCSV(csvText)
  return ingestCOGRecordsRows(rows, fileName)
}

export async function ingestCOGRecordsRows(
  rows: Record<string, string>[],
  fileName?: string,
): Promise<COGImportResult> {
  const session = await requireFacility()
  if (rows.length === 0)
    return {
      imported: 0,
      overwritten: 0,
      skipped: 0,
      errors: 0,
      matched: 0,
      unmatched: 0,
      onContractRate: 0,
    }

  const headers = Object.keys(rows[0])
  const mapping = await mapColumnsWithAI(
    headers,
    [
      { key: "vendorName", label: "Vendor / Supplier Name", required: true },
      {
        key: "transactionDate",
        label: "Date Ordered / Transaction Date",
        required: true,
      },
      {
        key: "description",
        label: "Product Name / Item Description",
        required: false,
      },
      {
        key: "refNumber",
        label: "Catalog / Product Reference / Vendor Item Number",
        required: false,
      },
      { key: "quantity", label: "Quantity Ordered", required: false },
      { key: "unitCost", label: "Unit Cost / Unit Price", required: false },
      {
        key: "extended",
        label: "Extended Cost / Total Line Cost",
        required: false,
      },
      { key: "poNumber", label: "Purchase Order Number", required: false },
      {
        key: "multiplier",
        label:
          "Multiplier / Case Pack / Units per Line / Conversion Factor / Conversion Factor Ordered",
        required: false,
      },
      {
        key: "category",
        label:
          "Category / Product Category / Item Category / Class / Commodity / Commodity Code / Department / Product Group / Product Line / Segment / Classification / Spend Category / UNSPSC",
        required: false,
      },
    ],
    rows,
  )

  const records = rows
    .map((row) => {
      const vendorName = get(row, mapping, "vendorName")
      const transactionDate = parseDate(get(row, mapping, "transactionDate"))
      if (!vendorName || !transactionDate) return null

      const description = get(row, mapping, "description")
      const refNumber = get(row, mapping, "refNumber")
      const quantity = parseInt(get(row, mapping, "quantity") || "1", 10) || 1
      const unitCost = parseMoney(get(row, mapping, "unitCost"))
      const rawMultiplier = get(row, mapping, "multiplier")
      const multiplier = rawMultiplier
        ? parseFloat(rawMultiplier.replace(/[^0-9.]/g, "")) || 1
        : 1
      const explicitExtended = parseMoney(get(row, mapping, "extended"))
      const extended =
        explicitExtended > 0
          ? explicitExtended
          : unitCost * quantity * multiplier

      const poNumber = get(row, mapping, "poNumber") || undefined
      const category = get(row, mapping, "category") || undefined

      return {
        vendorName,
        inventoryNumber: refNumber || description || vendorName || "Unknown",
        inventoryDescription: description || refNumber || "Unknown item",
        vendorItemNo: refNumber || undefined,
        poNumber,
        category,
        unitCost,
        extendedPrice: extended,
        quantity,
        transactionDate: transactionDate.toISOString(),
      }
    })
    .filter((r): r is NonNullable<typeof r> => r !== null)

  if (records.length === 0) {
    return {
      imported: 0,
      overwritten: 0,
      skipped: rows.length,
      errors: 0,
      matched: 0,
      unmatched: 0,
      onContractRate: 0,
    }
  }

  const dropped = rows.length - records.length
  const imported = await bulkImportCOGRecords({
    facilityId: session.facility.id,
    records,
    duplicateStrategy: "skip",
  })
  const result = { ...imported, skipped: imported.skipped + dropped }
  await logAudit({
    userId: session.user.id,
    action: "cog.imported_via_mass_upload",
    entityType: "cog_record",
    metadata: { ...result, fileName: fileName ?? null, rowCount: rows.length },
  })
  revalidatePath("/dashboard/cog-data")
  return result
}
