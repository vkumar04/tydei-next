"use server"

import { prisma } from "@/lib/db"
import { requireFacility } from "@/lib/actions/auth"
import { serialize } from "@/lib/serialize"

export interface DuplicateCheckKey {
  inventoryNumber: string
  vendorItemNo?: string | null
  transactionDate: string
  quantity?: number
  unitCost?: number
  extendedPrice?: number | null
}

export interface DuplicateMatch {
  inventoryNumber: string
  vendorItemNo: string | null
  transactionDate: string
  existingId: string
  existingDescription: string | null
  existingVendor: string | null
  existingUnitCost: number
}

const INVENTORY_IN_CHUNK = 5_000
const MAX_REPORTED_DUPLICATES = 50_000

function sameDay(a: Date, b: Date): boolean {
  return a.toISOString().slice(0, 10) === b.toISOString().slice(0, 10)
}

export async function checkCOGDuplicates(input: {
  facilityId?: string
  keys: DuplicateCheckKey[]
}): Promise<DuplicateMatch[]> {
  const { facility } = await requireFacility()

  if (input.keys.length === 0) return []

  const uniqueInventoryNumbers = Array.from(
    new Set(input.keys.map((k) => k.inventoryNumber).filter(Boolean)),
  )
  if (uniqueInventoryNumbers.length === 0) return []

  const keysByInventory = new Map<string, DuplicateCheckKey[]>()
  for (const k of input.keys) {
    const list = keysByInventory.get(k.inventoryNumber) ?? []
    list.push(k)
    keysByInventory.set(k.inventoryNumber, list)
  }

  const allMatches: DuplicateMatch[] = []

  for (let i = 0; i < uniqueInventoryNumbers.length; i += INVENTORY_IN_CHUNK) {
    const chunk = uniqueInventoryNumbers.slice(i, i + INVENTORY_IN_CHUNK)

    const existing = await prisma.cOGRecord.findMany({
      where: {
        facilityId: facility.id,
        inventoryNumber: { in: chunk },
      },
      select: {
        id: true,
        inventoryNumber: true,
        vendorItemNo: true,
        transactionDate: true,
        quantity: true,
        unitCost: true,
        extendedPrice: true,
        inventoryDescription: true,
        vendorName: true,
      },
    })

    for (const r of existing) {
      const candidates = keysByInventory.get(r.inventoryNumber)
      if (!candidates) continue
      for (const key of candidates) {
        if ((r.vendorItemNo ?? null) !== (key.vendorItemNo ?? null)) continue
        const keyDate = new Date(key.transactionDate)
        if (!sameDay(r.transactionDate, keyDate)) continue
        if (key.quantity !== undefined && r.quantity !== key.quantity) continue
        if (
          key.unitCost !== undefined &&
          Number(r.unitCost) !== key.unitCost
        ) {
          continue
        }
        if (key.extendedPrice !== undefined) {
          const rExt = r.extendedPrice === null ? null : Number(r.extendedPrice)
          if (rExt !== key.extendedPrice) continue
        }

        allMatches.push({
          inventoryNumber: r.inventoryNumber,
          vendorItemNo: r.vendorItemNo,
          transactionDate:
            r.transactionDate instanceof Date
              ? r.transactionDate.toISOString()
              : String(r.transactionDate),
          existingId: r.id,
          existingDescription: r.inventoryDescription,
          existingVendor: r.vendorName,
          existingUnitCost: Number(r.unitCost),
        })

        if (allMatches.length >= MAX_REPORTED_DUPLICATES) break
      }
      if (allMatches.length >= MAX_REPORTED_DUPLICATES) break
    }

    if (allMatches.length >= MAX_REPORTED_DUPLICATES) break
  }

  return serialize(allMatches.slice(0, MAX_REPORTED_DUPLICATES))
}
