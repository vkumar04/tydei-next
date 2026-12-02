"use server"

import { revalidatePath } from "next/cache"
import { prisma } from "@/lib/db"
import { requireFacility } from "@/lib/actions/auth"
import { requireCanMutate } from "@/lib/actions/auth-permissions"
import { logAudit } from "@/lib/audit"
import {
  parseMoney,
  mapColumnsWithAI,
  get,
  findOrCreateVendorByName,
  parseDate,
} from "./shared"

export async function ingestPricingFile(input: {
  rows?: Record<string, string>[]
  rowsJson?: string
  fileName?: string
  vendorHint?: string | null
}): Promise<{ imported: number; failed: number; vendorUsed: string | null }> {
  const session = await requireFacility()
  await requireCanMutate()
  const facilityId = session.facility.id
  const userId = session.user.id

  const rows: Record<string, string>[] =
    input.rows ??
    (input.rowsJson
      ? (JSON.parse(input.rowsJson) as Record<string, string>[])
      : [])

  const explicitVendor = input.vendorHint?.trim()
  const hint = input.fileName ?? ""
  let vendorId: string | null = explicitVendor
    ? await findOrCreateVendorByName(explicitVendor, { facilityId })
    : null

  if (!vendorId && hint) {
    const vendors = await prisma.vendor.findMany({
      select: { id: true, name: true, displayName: true, code: true },
    })
    const lowerHint = hint.toLowerCase()

    for (const v of vendors) {
      if (!v.code) continue
      const code = v.code.toLowerCase()
      if (code.length >= 2 && lowerHint.includes(code)) {
        vendorId = v.id
        break
      }
    }

    if (!vendorId) {
      const SKIP_TOKENS = new Set(["cog", "the", "inc", "llc", "corp", "co"])
      for (const v of vendors) {
        const candidates = [v.name, v.displayName].filter(Boolean) as string[]
        for (const c of candidates) {
          const token = c.toLowerCase().split(/\s+/)[0]
          if (SKIP_TOKENS.has(token)) continue
          if (token.length >= 4 && lowerHint.includes(token)) {
            vendorId = v.id
            break
          }
        }
        if (vendorId) break
      }
    }
  }

  if (!vendorId && rows.length > 0) {
    const firstRow = rows[0]
    const maybeVendor =
      firstRow["Manufacturer"] ??
      firstRow["Vendor"] ??
      firstRow["manufacturer"] ??
      ""
    if (maybeVendor.trim()) {
      vendorId = await findOrCreateVendorByName(maybeVendor.trim(), {
        facilityId,
      })
    }
  }

  if (!vendorId) {
    vendorId = await findOrCreateVendorByName(null, { facilityId })
  }

  let imported = 0
  let failed = 0

  const headers = rows.length > 0 ? Object.keys(rows[0]) : []
  const mapping = await mapColumnsWithAI(
    headers,
    [
      {
        key: "vendorItemNo",
        label:
          "Vendor Item Number / Catalog Number / Reference / Reference Number / Reference Numer / Ref No / SKU / Item No / Part No",
        required: true,
      },
      {
        key: "productDescription",
        label: "Product Description / Item Name",
        required: false,
      },
      {
        key: "contractPrice",
        label: "Contract Price / Unit Price / Net Cost",
        required: false,
      },
      { key: "listPrice", label: "List Price / MSRP", required: false },
      {
        key: "manufacturerNo",
        label: "Manufacturer Item Number",
        required: false,
      },
      { key: "uom", label: "Unit of Measure / UOM", required: false },
      { key: "category", label: "Category / Product Category", required: false },
      {
        key: "effectiveDate",
        label: "Effective Date / Start Date / Price Effective",
        required: false,
      },
      {
        key: "expirationDate",
        label: "Expiration Date / End Date / Price Expires",
        required: false,
      },
      {
        key: "carveOutPercent",
        label: "Carve-Out % / Carveout Percent / Carve Out Rate",
        required: false,
      },
    ],
    rows,
  )

  const today = new Date()
  for (const row of rows) {
    try {
      const vendorItemNo = get(row, mapping, "vendorItemNo")
      if (!vendorItemNo) {
        failed++
        continue
      }

      const contractPrice = parseMoney(get(row, mapping, "contractPrice"))
      const listPrice =
        parseMoney(get(row, mapping, "listPrice")) || contractPrice
      const productDescription =
        get(row, mapping, "productDescription") || vendorItemNo
      const manufacturerNo = get(row, mapping, "manufacturerNo") || undefined
      const uom = get(row, mapping, "uom") || undefined
      const category = get(row, mapping, "category") || undefined
      const effectiveDate =
        parseDate(get(row, mapping, "effectiveDate")) ?? today
      const expirationDate =
        parseDate(get(row, mapping, "expirationDate")) ?? undefined

      const rawCarveOutPercent = get(row, mapping, "carveOutPercent")
      const carveOutPercent = (() => {
        if (!rawCarveOutPercent) return null
        const cleaned = String(rawCarveOutPercent).replace(/[^\d.-]/g, "")
        if (!cleaned) return null
        const n = parseFloat(cleaned)
        if (!Number.isFinite(n)) return null
        return n > 1 ? n / 100 : n
      })()

      await prisma.pricingFile.create({
        data: {
          vendorId,
          facilityId,
          vendorItemNo,
          manufacturerNo,
          productDescription,
          listPrice: listPrice || 0,
          contractPrice: contractPrice || 0,
          effectiveDate,
          expirationDate,
          category,
          uom,
          carveOutPercent: carveOutPercent ?? undefined,
        },
      })
      imported++
    } catch {
      failed++
    }
  }

  const vendor = await prisma.vendor.findUnique({
    where: { id: vendorId },
    select: { name: true },
  })

  await logAudit({
    userId,
    action: "pricing.imported_via_mass_upload",
    entityType: "pricingFile",
    metadata: {
      imported,
      failed,
      vendorId,
      vendorName: vendor?.name,
      fileName: input.fileName ?? null,
      rowCount: rows.length,
    },
  })

  revalidatePath("/dashboard/cog-data")
  return { imported, failed, vendorUsed: vendor?.name ?? null }
}
