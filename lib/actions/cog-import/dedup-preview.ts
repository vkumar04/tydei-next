"use server"

import { prisma } from "@/lib/db"
import { requireFacility } from "@/lib/actions/auth"
import {
  detectDuplicates,
  type COGRecordForDedup,
  type DuplicateDetectionReport,
} from "@/lib/cog/duplicate-detection"

export interface PreviewCOGImportDuplicatesInput {
  records: Array<{
    inventoryNumber: string
    vendorItemNo: string | null
    transactionDate: string
    unitCost: number
    quantity: number
    extendedPrice?: number | null
    vendorName?: string | null
  }>
}

export async function previewCOGImportDuplicates(
  input: PreviewCOGImportDuplicatesInput,
): Promise<DuplicateDetectionReport> {
  const { facility } = await requireFacility()

  const existing = await prisma.cOGRecord.findMany({
    where: { facilityId: facility.id },
    select: {
      id: true,
      inventoryNumber: true,
      vendorItemNo: true,
      transactionDate: true,
      unitCost: true,
      quantity: true,
      extendedPrice: true,
      vendorName: true,
    },
  })

  const combined: COGRecordForDedup[] = [
    ...existing.map((r) => ({
      id: r.id,
      inventoryNumber: r.inventoryNumber,
      vendorItemNo: r.vendorItemNo,
      transactionDate: r.transactionDate,
      unitCost: Number(r.unitCost),
      quantity: r.quantity,
      extendedPrice:
        r.extendedPrice === null ? null : Number(r.extendedPrice),
      vendorName: r.vendorName,
    })),
    ...input.records.map((r) => ({
      inventoryNumber: r.inventoryNumber,
      vendorItemNo: r.vendorItemNo,
      transactionDate: new Date(r.transactionDate),
      unitCost: r.unitCost,
      quantity: r.quantity,
      extendedPrice: r.extendedPrice ?? r.unitCost * r.quantity,
      vendorName: r.vendorName ?? null,
    })),
  ]

  return detectDuplicates(combined)
}
