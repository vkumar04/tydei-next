"use server"

import { revalidatePath } from "next/cache"
import { prisma } from "@/lib/db"
import { unstable_rethrow } from "next/navigation"
import { failAction, UserFacingError } from "@/lib/action-result"
import { requireVendorDivisionScope } from "@/lib/divisions/caller-divisions"
import { requireCanMutate } from "@/lib/actions/auth-permissions"
import { serialize } from "@/lib/serialize"
import {
  createVendorPOSchema,
  poTypeLabel,
  vendorPOFulfillmentSchema,
  type CreateVendorPOInput,
  type VendorPOFulfillmentInput,
} from "@/lib/validators/purchase-orders"
import {
  canVendorAcknowledge,
  canVendorFulfil,
  fulfillmentStatusFor,
  poVendorProgress,
  type POVendorProgress,
} from "@/lib/purchase-orders/status-flow"
import type { POStatus, Prisma } from "@/lib/generated/prisma/client"
import {
  contractsOwnedByVendor,
  contractsPrimaryOwnedByVendor,
  primaryContractOwnershipWhereVendor,
  optionalContractVisibleWhere,
  purchaseOrderLinesVisibleWhere,
  purchaseOrderPrimaryVisibleWhere,
} from "@/lib/actions/contracts-vendor-auth"
import { contractsOwnedByFacility } from "@/lib/actions/contracts-auth"
import {
  engineEligibleContractOnDateWhere,
  inForceContractWhere,
} from "@/lib/contracts/lifecycle-status"
import { findVisiblePricingFiles } from "@/lib/divisions/visible-pricing-items"
import { logAudit } from "@/lib/audit"
import {
  assertPOLinesUnambiguous,
  loadPOContracts,
  loadStoredLineContractPrices,
  resolvePOLineContracts,
} from "@/lib/purchase-orders/line-contracts"
import { poLineItemNumber } from "@/lib/purchase-orders/resolve-line-contract"
import {
  findPOProducts,
  pricingFileCandidates,
  type POProductResult,
} from "@/lib/purchase-orders/product-search"

export type {
  CreateVendorPOInput,
  VendorPOFulfillmentInput,
} from "@/lib/validators/purchase-orders"

export interface VendorPORow {
  id: string
  poNumber: string
  facilityId: string
  facilityName: string
  orderDate: string
  totalCost: number | null
  financialsRestricted: boolean
  status: string
  vendorProgress: POVendorProgress | null
  poType: string
  isOffContract: boolean
  itemCount: number
  receivedDate: string | null
}

export interface VendorPOListResult {
  orders: VendorPORow[]
  total: number
  totalValue: number
  statusCounts: Record<POStatus, number>
}

function parseOrderDate(value: string | undefined): Date {
  const parsed = value ? new Date(value) : new Date()
  return Number.isNaN(parsed.getTime()) ? new Date() : parsed
}

export async function getVendorPurchaseOrders(input?: {
  page?: number
  pageSize?: number
}): Promise<VendorPOListResult> {
  const { vendor, divisionIds } = await requireVendorDivisionScope()

  const page = Math.max(1, input?.page ?? 1)
  const pageSize = Math.min(100, Math.max(1, input?.pageSize ?? 50))
  const where: Prisma.PurchaseOrderWhereInput = {
    AND: [
      { vendorId: vendor.id },
      optionalContractVisibleWhere(vendor.id, divisionIds),
      purchaseOrderLinesVisibleWhere(vendor.id, divisionIds),
    ],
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
      orderBy: [{ orderDate: "desc" }, { createdAt: "desc" }, { id: "desc" }],
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    prisma.purchaseOrder.count({ where }),
    prisma.purchaseOrder.aggregate({
      where: {
        AND: [
          purchaseOrderPrimaryVisibleWhere(vendor.id, divisionIds),
          { status: { not: "cancelled" } },
        ],
      },
      _sum: { totalCost: true },
    }),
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

  const primaryRows =
    pos.length === 0
      ? []
      : await prisma.purchaseOrder.findMany({
          where: {
            AND: [
              { id: { in: pos.map((p) => p.id) } },
              purchaseOrderPrimaryVisibleWhere(vendor.id, divisionIds),
            ],
          },
          select: {
            id: true,
            poType: true,
            status: true,
            acknowledgedAt: true,
            fulfillmentStatus: true,
          },
        })
  const poTypeById = new Map(primaryRows.map((r) => [r.id, r.poType]))
  const progressById = new Map(
    primaryRows.map((r) => [r.id, poVendorProgress(r)]),
  )

  return serialize({
    orders: pos.map((p) => ({
      id: p.id,
      poNumber: p.poNumber,
      facilityId: p.facilityId,
      facilityName: p.facility.name,
      orderDate: p.orderDate.toISOString(),
      totalCost: poTypeById.has(p.id) ? Number(p.totalCost ?? 0) : null,
      financialsRestricted: !poTypeById.has(p.id),
      status: p.status,
      vendorProgress: progressById.get(p.id) ?? null,
      poType: poTypeLabel(poTypeById.get(p.id)),
      isOffContract: p.isOffContract,
      itemCount: p._count.lineItems,
      receivedDate:
        p.status === "completed" ? p.updatedAt.toISOString() : null,
    })),
    total,
    totalValue: Number(sumAgg._sum.totalCost ?? 0),
    statusCounts,
  })
}

export interface VendorPOLineRow {
  id: string
  itemNumber: string | null
  description: string
  quantity: number
  unitPrice: number
  extendedPrice: number
  uom: string
  quantityFulfilled: number
  isOffContract: boolean
  contractName: string | null
  contractPrice: number | null
  lotNumber: string | null
  serialNumber: string | null
}

export interface VendorPODetail {
  id: string
  poNumber: string
  facilityName: string
  orderDate: string
  totalCost: number
  status: string
  poType: string
  isOffContract: boolean
  contractName: string | null
  acknowledgedAt: string | null
  fulfillmentStatus: string | null
  fulfilledAt: string | null
  vendorProgress: POVendorProgress | null
  canAcknowledge: boolean
  canFulfil: boolean
  lineItems: VendorPOLineRow[]
}

export async function getVendorPurchaseOrder(
  id: string,
): Promise<VendorPODetail | null> {
  const { vendor, divisionIds } = await requireVendorDivisionScope()
  if (typeof id !== "string" || !id) return null

  const po = await prisma.purchaseOrder.findFirst({
    where: {
      AND: [
        { id, vendorId: vendor.id },
        purchaseOrderPrimaryVisibleWhere(vendor.id, divisionIds),
      ],
    },
    select: {
      id: true,
      poNumber: true,
      orderDate: true,
      totalCost: true,
      status: true,
      poType: true,
      isOffContract: true,
      acknowledgedAt: true,
      fulfillmentStatus: true,
      fulfilledAt: true,
      facility: { select: { name: true } },
      contract: { select: { name: true } },
      lineItems: {
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        select: {
          id: true,
          sku: true,
          vendorItemNo: true,
          inventoryDescription: true,
          quantity: true,
          quantityFulfilled: true,
          unitPrice: true,
          extendedPrice: true,
          uom: true,
          isOffContract: true,
          lotNumber: true,
          serialNumber: true,
          contractId: true,
          contract: { select: { name: true } },
        },
      },
    },
  })
  if (!po) return null

  const contractPrices = await loadStoredLineContractPrices(
    prisma,
    po.lineItems.map((li) => ({
      contractId: li.contractId,
      vendorItemNo: li.vendorItemNo,
      sku: li.sku,
    })),
    po.orderDate,
  )

  return serialize({
    id: po.id,
    poNumber: po.poNumber,
    facilityName: po.facility.name,
    orderDate: po.orderDate.toISOString(),
    totalCost: Number(po.totalCost ?? 0),
    status: po.status,
    poType: poTypeLabel(po.poType),
    isOffContract: po.isOffContract,
    contractName: po.contract?.name ?? null,
    acknowledgedAt: po.acknowledgedAt?.toISOString() ?? null,
    fulfillmentStatus: po.fulfillmentStatus,
    fulfilledAt: po.fulfilledAt?.toISOString() ?? null,
    vendorProgress: poVendorProgress(po),
    canAcknowledge: canVendorAcknowledge(po),
    canFulfil: canVendorFulfil(po),
    lineItems: po.lineItems.map((li, index) => ({
      id: li.id,
      contractPrice: contractPrices[index],
      itemNumber: poLineItemNumber(li),
      description: li.inventoryDescription,
      quantity: li.quantity,
      unitPrice: Number(li.unitPrice),
      extendedPrice: Number(li.extendedPrice),
      uom: li.uom,
      quantityFulfilled: li.quantityFulfilled,
      isOffContract: li.isOffContract,
      contractName: li.contract?.name ?? null,
      lotNumber: li.lotNumber,
      serialNumber: li.serialNumber,
    })),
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
  const primaryFirst = [
    ...contracts.filter((c) => c.vendorId === vendor.id),
    ...contracts.filter((c) => c.vendorId !== vendor.id),
  ]
  for (const c of primaryFirst) {
    const isPrimary = c.vendorId === vendor.id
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
        contractId: isPrimary ? c.id : null,
        contractName: isPrimary ? c.name : null,
      })
    }
  }
  results.sort((a, b) => a.name.localeCompare(b.name))
  return serialize(results)
}

const SEARCH_LIMIT = 30
const FACILITY_LIMIT = 200

export type VendorProductRow = POProductResult

async function findVendorProducts(input: {
  vendorId: string
  divisionIds: string[] | undefined
  facilityId: string | undefined
  query: string | undefined
  orderDate: string | undefined
  limit: number
}): Promise<VendorProductRow[]> {
  const { vendorId, divisionIds, facilityId, query, limit } = input
  const orderDate = parseOrderDate(input.orderDate)
  const [contracts, pricingFiles] = await Promise.all([
    facilityId
      ? loadPOContracts(prisma, {
          AND: [
            contractsPrimaryOwnedByVendor(vendorId, divisionIds),
            contractsOwnedByFacility(facilityId),
            engineEligibleContractOnDateWhere(orderDate),
          ],
        })
      : Promise.resolve([]),
    findVisiblePricingFiles({ vendorId, divisionIds, facilityId, query, limit }),
  ])
  return findPOProducts({
    contracts,
    query,
    offContract: pricingFileCandidates(pricingFiles),
    limit,
    orderDate,
  })
}

export async function searchVendorProducts(input: {
  vendorId?: string
  facilityId?: string
  query: string
  orderDate?: string
}): Promise<VendorProductRow[]> {
  const { vendor, divisionIds } = await requireVendorDivisionScope()
  const query = typeof input.query === "string" ? input.query.trim() : ""
  const facilityId =
    typeof input.facilityId === "string" && input.facilityId
      ? input.facilityId
      : undefined

  if (query.length < 2) return []

  const results = await findVendorProducts({
    vendorId: vendor.id,
    divisionIds,
    facilityId,
    query,
    orderDate: typeof input.orderDate === "string" ? input.orderDate : undefined,
    limit: SEARCH_LIMIT,
  })
  return serialize(results)
}

export async function getVendorFacilityProducts(input: {
  vendorId?: string
  facilityId: string
  orderDate?: string
}): Promise<VendorProductRow[]> {
  const { vendor, divisionIds } = await requireVendorDivisionScope()
  const facilityId = typeof input.facilityId === "string" ? input.facilityId : ""
  if (!facilityId) return []

  const results = await findVendorProducts({
    vendorId: vendor.id,
    divisionIds,
    facilityId,
    query: undefined,
    orderDate: typeof input.orderDate === "string" ? input.orderDate : undefined,
    limit: FACILITY_LIMIT,
  })
  return serialize(results)
}

export async function createVendorPurchaseOrder(rawInput: CreateVendorPOInput) {
  const scope = await requireVendorDivisionScope()
  try {
    await requireCanMutate()
    return await createVendorPurchaseOrderForScope(scope, rawInput)
  } catch (err) {
    unstable_rethrow(err)
    return failAction("[createVendorPurchaseOrder]", err, "Failed to create the purchase order", {
      vendorId: scope.vendor.id,
    })
  }
}

async function createVendorPurchaseOrderForScope(
  { vendor, divisionIds, user }: Awaited<ReturnType<typeof requireVendorDivisionScope>>,
  rawInput: CreateVendorPOInput,
) {
  const input = createVendorPOSchema.parse(rawInput)

  const hasRelationship =
    (await prisma.contract.count({
      where: {
        AND: [
          contractsOwnedByVendor(vendor.id, divisionIds),
          contractsOwnedByFacility(input.facilityId),
        ],
      },
    })) > 0 ||
    (await prisma.purchaseOrder.count({
      where: { vendorId: vendor.id, facilityId: input.facilityId },
    })) > 0
  if (!hasRelationship) {
    throw new UserFacingError(
      "No relationship with this facility — purchase orders are only allowed at facilities you already serve.",
    )
  }

  if (input.contractId) {
    const contract = await prisma.contract.findFirst({
      where: primaryContractOwnershipWhereVendor(input.contractId, vendor.id, divisionIds),
      select: {
        facilityId: true,
        contractFacilities: { select: { facilityId: true } },
      },
    })
    if (!contract) {
      throw new UserFacingError("Contract not found or not owned by this vendor.")
    }
    const facilityOnContract =
      contract.facilityId === input.facilityId ||
      contract.contractFacilities.some(
        (cf) => cf.facilityId === input.facilityId,
      )
    if (!facilityOnContract) {
      throw new UserFacingError("Contract belongs to a different facility.")
    }
  }

  const orderDate = new Date(input.orderDate)
  const resolved = await resolvePOLineContracts(
    prisma,
    {
      AND: [
        contractsPrimaryOwnedByVendor(vendor.id, divisionIds),
        contractsOwnedByFacility(input.facilityId),
        engineEligibleContractOnDateWhere(orderDate),
      ],
    },
    input.lineItems.map((item) => ({
      ...item,
      contractId: item.contractId ?? input.contractId,
    })),
    orderDate,
  )
  assertPOLinesUnambiguous(input.lineItems, resolved.lines)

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
        contractId: resolved.summary.contractId,
        orderDate,
        totalCost,
        status: "pending",
        poType: input.poType,
        isOffContract: resolved.summary.isOffContract,
        lineItems: {
          create: input.lineItems.map((item, index) => ({
            sku: item.sku?.trim() || null,
            inventoryDescription: item.inventoryDescription,
            vendorItemNo: poLineItemNumber(item),
            quantity: item.quantity,
            unitPrice: item.unitPrice,
            extendedPrice: item.quantity * item.unitPrice,
            uom: item.uom,
            isOffContract: resolved.lines[index].isOffContract,
            contractId: resolved.lines[index].contractId,
            lotNumber: item.lotNumber || null,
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

  await logAudit({
    userId: user.id,
    action: "purchaseOrder.created",
    entityType: "purchaseOrder",
    entityId: po.id,
    metadata: {
      poNumber: po.poNumber,
      source: "vendor",
      vendorId: vendor.id,
      facilityId: input.facilityId,
      poType: input.poType,
      lineItemCount: input.lineItems.length,
      totalCost,
      contractIds: resolved.summary.contractIds,
      status: po.status,
    },
  })

  return serialize({
    id: po.id,
    poNumber: po.poNumber,
    facilityName: po.facility.name,
    orderDate: po.orderDate.toISOString(),
    totalCost: Number(po.totalCost ?? 0),
    status: po.status,
  })
}

function vendorActionablePOWhere(
  id: string,
  vendorId: string,
  divisionIds: string[] | undefined,
): Prisma.PurchaseOrderWhereInput {
  return {
    AND: [
      { id, vendorId },
      purchaseOrderPrimaryVisibleWhere(vendorId, divisionIds),
    ],
  }
}

export async function acknowledgeVendorPurchaseOrder(
  id: string,
): Promise<{ id: string; acknowledgedAt: string }> {
  const { vendor, divisionIds, user } = await requireVendorDivisionScope()
  await requireCanMutate()
  if (typeof id !== "string" || !id) throw new Error("Purchase order not found")

  const acknowledgedAt = new Date()
  await prisma.$transaction(async (tx) => {
    const po = await tx.purchaseOrder.findFirst({
      where: vendorActionablePOWhere(id, vendor.id, divisionIds),
      select: {
        id: true,
        poNumber: true,
        facilityId: true,
        status: true,
        acknowledgedAt: true,
        fulfillmentStatus: true,
      },
    })
    if (!po) throw new Error("Purchase order not found")
    if (!canVendorAcknowledge(po)) {
      throw new Error(
        po.acknowledgedAt
          ? "This purchase order is already acknowledged"
          : "Only a purchase order sent to you can be acknowledged",
      )
    }
    const claimed = await tx.purchaseOrder.updateMany({
      where: { id, vendorId: vendor.id, status: "sent", acknowledgedAt: null },
      data: { acknowledgedAt, acknowledgedById: user.id },
    })
    if (claimed.count !== 1) {
      throw new Error("This purchase order changed; reload it and try again")
    }
    await tx.auditLog.create({
      data: {
        userId: user.id,
        action: "purchaseOrder.acknowledged",
        entityType: "purchaseOrder",
        entityId: id,
        metadata: {
          poNumber: po.poNumber,
          source: "vendor",
          vendorId: vendor.id,
          facilityId: po.facilityId,
        },
      },
    })
  })

  revalidatePath("/dashboard/purchase-orders")
  revalidatePath(`/dashboard/purchase-orders/${id}`)
  return serialize({ id, acknowledgedAt: acknowledgedAt.toISOString() })
}

export async function updateVendorPOFulfillment(
  rawInput: VendorPOFulfillmentInput,
): Promise<{ id: string; fulfillmentStatus: "partial" | "fulfilled" | null }> {
  const { vendor, divisionIds, user } = await requireVendorDivisionScope()
  await requireCanMutate()
  const input = vendorPOFulfillmentSchema.parse(rawInput)
  const id = input.id

  const now = new Date()
  const fulfillmentStatus = await prisma.$transaction(async (tx) => {
    const po = await tx.purchaseOrder.findFirst({
      where: vendorActionablePOWhere(id, vendor.id, divisionIds),
      select: {
        id: true,
        poNumber: true,
        facilityId: true,
        status: true,
        acknowledgedAt: true,
        fulfillmentStatus: true,
        lineItems: {
          select: { id: true, quantity: true, quantityFulfilled: true },
        },
      },
    })
    if (!po) throw new Error("Purchase order not found")
    if (!canVendorFulfil(po)) {
      throw new Error(
        po.status === "sent"
          ? "Acknowledge the purchase order before recording what shipped"
          : "Only a purchase order sent to you can be fulfilled",
      )
    }

    const requested = new Map(
      (input.lines ?? []).map((l) => [l.lineId, l.quantityFulfilled]),
    )
    for (const lineId of requested.keys()) {
      if (!po.lineItems.some((li) => li.id === lineId)) {
        throw new Error("A line is not on this purchase order")
      }
    }
    const next = po.lineItems.map((li) => {
      const quantityFulfilled = input.markAllFulfilled
        ? li.quantity
        : (requested.get(li.id) ?? li.quantityFulfilled)
      if (quantityFulfilled > li.quantity) {
        throw new Error("Shipped quantity cannot exceed the ordered quantity")
      }
      return { ...li, before: li.quantityFulfilled, quantityFulfilled }
    })

    const changed = next.filter((li) => li.before !== li.quantityFulfilled)
    for (const li of changed) {
      const updated = await tx.pOLineItem.updateMany({
        where: {
          id: li.id,
          purchaseOrderId: id,
          purchaseOrder: { vendorId: vendor.id },
        },
        data: { quantityFulfilled: li.quantityFulfilled },
      })
      if (updated.count !== 1) {
        throw new Error("This purchase order changed; reload it and try again")
      }
    }

    const status = fulfillmentStatusFor(next)
    const claimed = await tx.purchaseOrder.updateMany({
      where: {
        id,
        vendorId: vendor.id,
        status: "sent",
        acknowledgedAt: { not: null },
      },
      data: {
        fulfillmentStatus: status,
        fulfilledAt: status ? now : null,
        fulfilledById: status ? user.id : null,
      },
    })
    if (claimed.count !== 1) {
      throw new Error("This purchase order changed; reload it and try again")
    }
    await tx.auditLog.create({
      data: {
        userId: user.id,
        action: "purchaseOrder.fulfillmentUpdated",
        entityType: "purchaseOrder",
        entityId: id,
        metadata: {
          poNumber: po.poNumber,
          source: "vendor",
          vendorId: vendor.id,
          facilityId: po.facilityId,
          fulfillmentStatusBefore: po.fulfillmentStatus,
          fulfillmentStatusAfter: status,
          lines: changed.map((li) => ({
            lineId: li.id,
            quantity: li.quantity,
            quantityFulfilledBefore: li.before,
            quantityFulfilledAfter: li.quantityFulfilled,
          })),
        },
      },
    })
    return status
  })

  revalidatePath("/dashboard/purchase-orders")
  revalidatePath(`/dashboard/purchase-orders/${id}`)
  return serialize({ id, fulfillmentStatus })
}
