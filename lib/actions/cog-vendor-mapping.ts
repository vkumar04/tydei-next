"use server"

import { prisma } from "@/lib/db"
import { requireFacility } from "@/lib/actions/auth"
import { requireCanMutate } from "@/lib/actions/auth-permissions"
import { recomputeMatchStatusesForVendor } from "@/lib/cog/recompute"
import {
  accrualRecomputeWarnings,
  recomputeAccrualsAfterCogChange,
} from "@/lib/contracts/recompute/after-cog-change"
import { revalidatePath } from "next/cache"
import { engineEligibleContractWhere } from "@/lib/contracts/lifecycle-status"
import { insensitiveEquals } from "@/lib/db/insensitive-equals"

export interface CogVendorMapping {
  vendorName: string
  recordCount: number
  totalSpend: number
  currentVendorId: string | null
  currentVendorName: string | null
  hasActiveContract: boolean
}

export async function getCOGVendorMappings(): Promise<CogVendorMapping[]> {
  const { facility } = await requireFacility()

  const grouped = await prisma.cOGRecord.groupBy({
    by: ["vendorName", "vendorId"],
    where: { facilityId: facility.id },
    _count: { _all: true },
    _sum: { extendedPrice: true },
  })

  const vendorIds = Array.from(
    new Set(grouped.map((g) => g.vendorId).filter((v): v is string => !!v)),
  )

  const vendors = vendorIds.length
    ? await prisma.vendor.findMany({
        where: { id: { in: vendorIds } },
        select: {
          id: true,
          name: true,
          displayName: true,
          contracts: {
            where: {
              facilityId: facility.id,
              ...engineEligibleContractWhere(),
            },
            select: { id: true },
            take: 1,
          },
        },
      })
    : []
  const vendorMap = new Map(vendors.map((v) => [v.id, v]))

  const byName = new Map<string, CogVendorMapping>()
  for (const g of grouped) {
    const display = (g.vendorName ?? "").trim()
    if (!display) continue
    const key = display.toLowerCase()
    const vendor = g.vendorId ? vendorMap.get(g.vendorId) : null
    const existing = byName.get(key)
    const row: CogVendorMapping = {
      vendorName: existing?.vendorName ?? display,
      recordCount: (existing?.recordCount ?? 0) + (g._count?._all ?? 0),
      totalSpend:
        (existing?.totalSpend ?? 0) + Number(g._sum?.extendedPrice ?? 0),
      currentVendorId: g.vendorId ?? existing?.currentVendorId ?? null,
      currentVendorName: vendor
        ? vendor.displayName ?? vendor.name
        : existing?.currentVendorName ?? null,
      hasActiveContract:
        existing?.hasActiveContract || !!vendor?.contracts.length,
    }
    byName.set(key, row)
  }

  return Array.from(byName.values()).sort(
    (a, b) => b.totalSpend - a.totalSpend,
  )
}

export interface VendorOption {
  id: string
  name: string
  hasActiveContract: boolean
}

export async function listVendorsForRemap(): Promise<VendorOption[]> {
  const { facility } = await requireFacility()
  const vendors = await prisma.vendor.findMany({
    select: {
      id: true,
      name: true,
      displayName: true,
      contracts: {
        where: {
          facilityId: facility.id,
          ...engineEligibleContractWhere(),
        },
        select: { id: true },
        take: 1,
      },
    },
    orderBy: { name: "asc" },
  })
  return vendors.map((v) => ({
    id: v.id,
    name: v.displayName ?? v.name,
    hasActiveContract: v.contracts.length > 0,
  }))
}

export async function remapCOGVendorName(input: {
  vendorName: string
  newVendorId: string | null
}): Promise<{
  recordsUpdated: number
  recomputeFailures: { step: string; reason: string }[]
}> {
  const { facility } = await requireFacility()
  await requireCanMutate()
  const name = input.vendorName.trim()
  if (!name) throw new Error("vendorName required")

  const previous = await prisma.cOGRecord.findMany({
    where: {
      facilityId: facility.id,
      vendorName: insensitiveEquals(name),
    },
    select: { vendorId: true },
    distinct: ["vendorId"],
  })
  const previousVendorIds = previous
    .map((r) => r.vendorId)
    .filter((v): v is string => !!v)

  let targetVendorName: string | null = null
  if (input.newVendorId) {
    // auth-scope-scanner-skip: Vendor is a global (non-tenant) table; read only to label the remap target
    const vendor = await prisma.vendor.findUnique({
      where: { id: input.newVendorId },
      select: { id: true, name: true, displayName: true },
    })
    if (!vendor) throw new Error("Target vendor not found")
    targetVendorName = vendor.displayName ?? vendor.name
  }

  const updated = await prisma.cOGRecord.updateMany({
    where: {
      facilityId: facility.id,
      vendorName: insensitiveEquals(name),
    },
    data: { vendorId: input.newVendorId },
  })

  if (input.newVendorId) {
    await prisma.vendorNameMapping.upsert({
      where: {
        facilityId_cogVendorName: { facilityId: facility.id, cogVendorName: name },
      },
      create: {
        facilityId: facility.id,
        cogVendorName: name,
        mappedVendorId: input.newVendorId,
        mappedVendorName: targetVendorName,
        isConfirmed: true,
      },
      update: {
        mappedVendorId: input.newVendorId,
        mappedVendorName: targetVendorName,
        isConfirmed: true,
      },
    })
  } else {
    await prisma.vendorNameMapping.deleteMany({
      where: { facilityId: facility.id, cogVendorName: name },
    })
  }

  const toRecompute = new Set<string>(previousVendorIds)
  if (input.newVendorId) toRecompute.add(input.newVendorId)
  for (const vendorId of toRecompute) {
    await recomputeMatchStatusesForVendor(vendorId, facility.id)
  }
  const accrualReport = await recomputeAccrualsAfterCogChange(facility.id, toRecompute)

  revalidatePath("/dashboard/cog-data")
  revalidatePath("/dashboard/contracts")
  return {
    recordsUpdated: updated.count,
    recomputeFailures: accrualRecomputeWarnings(accrualReport),
  }
}
