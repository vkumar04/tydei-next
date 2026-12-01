"use server"

import { prisma } from "@/lib/db"
import { requireVendorDivisionScope } from "@/lib/divisions/caller-divisions"
import { requireCanMutate } from "@/lib/actions/auth-permissions"
import { serialize } from "@/lib/serialize"
import {
  createVendorPOSchema,
  type CreateVendorPOInput,
} from "@/lib/validators/purchase-orders"
import type { POStatus, Prisma } from "@/lib/generated/prisma/client"
import {
  contractOwnershipWhereVendor,
  contractsOwnedByVendor,
  optionalContractVisibleWhere,
} from "@/lib/actions/contracts-vendor-auth"
import { inForceContractWhere } from "@/lib/contracts/lifecycle-status"
import { findVisiblePricingFiles } from "@/lib/divisions/visible-pricing-items"

export type { CreateVendorPOInput } from "@/lib/validators/purchase-orders"

export interface VendorPORow {
  id: string
  poNumber: string
  facilityId: string
  facilityName: string
  orderDate: string
  totalCost: number
  status: string
  poType: string
  itemCount: number
  receivedDate: string | null
}

export interface VendorPOListResult {
  orders: VendorPORow[]
  total: number
  totalValue: number
  statusCounts: Record<POStatus, number>
}

export async function getVendorPurchaseOrders(input?: {
  page?: number
  pageSize?: number
}): Promise<VendorPOListResult> {
  const { vendor, divisionIds } = await requireVendorDivisionScope()

  const page = Math.max(1, input?.page ?? 1)
  const pageSize = Math.min(100, Math.max(1, input?.pageSize ?? 50))
  const where: Prisma.PurchaseOrderWhereInput = {
    AND: [{ vendorId: vendor.id }, optionalContractVisibleWhere(vendor.id, divisionIds)],
  }

  const [pos, total, sumAgg, statusGroups] = await Promise.all([
    prisma.purchaseOrder.findMany({
      where,
      select: {
        id: true,
        poNumber: true,
        facilityId: true,
        orderDate: true,
        totalCost: true,
        status: true,
        isOffContract: true,
        updatedAt: true,
        facility: { select: { name: true } },
        _count: { select: { lineItems: true } },
      },
      orderBy: { orderDate: "desc" },
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    prisma.purchaseOrder.count({ where }),
    prisma.purchaseOrder.aggregate({ where, _sum: { totalCost: true } }),
    prisma.purchaseOrder.groupBy({
      by: ["status"],
      where,
      _count: { _all: true },
    }),
  ])

  const statusCounts: Record<POStatus, number> = {
    draft: 0,
    pending: 0,
    approved: 0,
    sent: 0,
    completed: 0,
    cancelled: 0,
  }
  for (const g of statusGroups) statusCounts[g.status] = g._count._all

  return serialize({
    orders: pos.map((p) => ({
      id: p.id,
      poNumber: p.poNumber,
      facilityId: p.facilityId,
      facilityName: p.facility.name,
      orderDate: p.orderDate.toISOString(),
      totalCost: Number(p.totalCost ?? 0),
      status: p.status,
      poType: p.isOffContract ? "Off-Contract" : "Standard",
      itemCount: p._count.lineItems,
      receivedDate:
        p.status === "completed" ? p.updatedAt.toISOString() : null,
    })),
    total,
    totalValue: Number(sumAgg._sum.totalCost ?? 0),
    statusCounts,
  })
}

export interface VendorFacilityRow {
  id: string
  name: string
  contractId: string | null
  contractName: string | null
}

export async function getVendorFacilities(_vendorId?: string): Promise<VendorFacilityRow[]> {
  const { vendor, divisionIds } = await requireVendorDivisionScope()

  const contracts = await prisma.contract.findMany({
    where: { AND: [contractsOwnedByVendor(vendor.id, divisionIds), inForceContractWhere()] },
    include: {
      facility: { select: { id: true, name: true } },
      contractFacilities: {
        include: { facility: { select: { id: true, name: true } } },
      },
    },
    orderBy: { facility: { name: "asc" } },
  })

  const seen = new Set<string>()
  const results: VendorFacilityRow[] = []
  for (const c of contracts) {
    const members: { id: string; name: string }[] = []
    if (c.facilityId && c.facility) {
      members.push({ id: c.facilityId, name: c.facility.name })
    }
    for (const cf of c.contractFacilities) {
      members.push({ id: cf.facilityId, name: cf.facility.name })
    }
    for (const m of members) {
      if (seen.has(m.id)) continue
      seen.add(m.id)
      results.push({
        id: m.id,
        name: m.name,
        contractId: c.id,
        contractName: c.name,
      })
    }
  }
  results.sort((a, b) => a.name.localeCompare(b.name))
  return serialize(results)
}

const SEARCH_LIMIT = 30
const FACILITY_LIMIT = 200

export interface VendorProductRow {
  id: string
  vendorItemNo: string
  description: string
  contractPrice: number | null
  listPrice: number | null
  uom: string
  category: string | null
}

export async function searchVendorProducts(input: {
  vendorId?: string
  facilityId?: string
  query: string
}): Promise<VendorProductRow[]> {
  const { vendor, divisionIds } = await requireVendorDivisionScope()
  const vendorId = vendor.id
  const { facilityId, query } = input

  if (!query || query.length < 2) return []

  const results = await findVisiblePricingFiles({
    vendorId,
    divisionIds,
    facilityId,
    query,
    limit: SEARCH_LIMIT,
  })

  return serialize(
    results.map((r) => ({
      id: r.id,
      vendorItemNo: r.vendorItemNo,
      description: r.productDescription,
      contractPrice: r.contractPrice ? Number(r.contractPrice) : null,
      listPrice: r.listPrice ? Number(r.listPrice) : null,
      uom: r.uom,
      category: r.category,
    }))
  )
}

export async function getVendorFacilityProducts(input: {
  vendorId?: string
  facilityId: string
}): Promise<VendorProductRow[]> {
  const { vendor, divisionIds } = await requireVendorDivisionScope()
  const vendorId = vendor.id
  const { facilityId } = input
  if (!facilityId) return []

  const results = await findVisiblePricingFiles({
    vendorId,
    divisionIds,
    facilityId,
    limit: FACILITY_LIMIT,
  })

  return serialize(
    results.map((r) => ({
      id: r.id,
      vendorItemNo: r.vendorItemNo,
      description: r.productDescription,
      contractPrice: r.contractPrice ? Number(r.contractPrice) : null,
      listPrice: r.listPrice ? Number(r.listPrice) : null,
      uom: r.uom,
      category: r.category,
    }))
  )
}

export async function createVendorPurchaseOrder(rawInput: CreateVendorPOInput) {
  const { vendor, divisionIds } = await requireVendorDivisionScope()
  await requireCanMutate()

  const input = createVendorPOSchema.parse(rawInput)

  if (input.contractId) {
    const contract = await prisma.contract.findFirst({
      where: contractOwnershipWhereVendor(input.contractId, vendor.id, divisionIds),
      select: {
        facilityId: true,
        contractFacilities: { select: { facilityId: true } },
      },
    })
    if (!contract) {
      throw new Error("Contract not found or not owned by this vendor.")
    }
    const facilityOnContract =
      contract.facilityId === input.facilityId ||
      contract.contractFacilities.some(
        (cf) => cf.facilityId === input.facilityId,
      )
    if (!facilityOnContract) {
      throw new Error("Contract belongs to a different facility.")
    }
  } else {
    const hasRelationship =
      (await prisma.contract.count({
        where: {
          AND: [
            contractsOwnedByVendor(vendor.id, divisionIds),
            {
              OR: [
                { facilityId: input.facilityId },
                {
                  contractFacilities: {
                    some: { facilityId: input.facilityId },
                  },
                },
              ],
            },
          ],
        },
      })) > 0 ||
      (await prisma.purchaseOrder.count({
        where: { vendorId: vendor.id, facilityId: input.facilityId },
      })) > 0
    if (!hasRelationship) {
      throw new Error(
        "No relationship with this facility — off-contract POs are only allowed at facilities you already serve.",
      )
    }
  }

  const totalCost = input.lineItems.reduce(
    (sum, item) => sum + item.quantity * item.unitPrice,
    0
  )

  const createOnce = async (attempt: number) => {
    const count = await prisma.purchaseOrder.count({
      where: { facilityId: input.facilityId },
    })
    const poNumber = `PO-${String(count + 1 + attempt).padStart(5, "0")}`
    return prisma.purchaseOrder.create({
      data: {
        poNumber,
        facilityId: input.facilityId,
        vendorId: vendor.id,
        contractId: input.contractId ?? null,
        orderDate: new Date(input.orderDate),
        totalCost,
        status: "pending",
        isOffContract: !input.contractId,
        lineItems: {
          create: input.lineItems.map((item) => ({
            sku: item.sku,
            inventoryDescription: item.inventoryDescription,
            vendorItemNo: item.vendorItemNo,
            quantity: item.quantity,
            unitPrice: item.unitPrice,
            extendedPrice: item.quantity * item.unitPrice,
            uom: item.uom,
            isOffContract: item.isOffContract,
          })),
        },
      },
      include: { lineItems: true, facility: { select: { name: true } } },
    })
  }

  let po: Awaited<ReturnType<typeof createOnce>> | undefined
  for (let attempt = 0; attempt < 3 && !po; attempt++) {
    try {
      po = await createOnce(attempt)
    } catch (err) {
      const isUniqueCollision =
        err !== null &&
        typeof err === "object" &&
        "code" in err &&
        (err as { code?: unknown }).code === "P2002"
      if (!isUniqueCollision || attempt >= 2) throw err
    }
  }
  if (!po) throw new Error("Failed to allocate a PO number")

  return serialize({
    id: po.id,
    poNumber: po.poNumber,
    facilityName: po.facility.name,
    orderDate: po.orderDate.toISOString(),
    totalCost: Number(po.totalCost ?? 0),
    status: po.status,
  })
}
