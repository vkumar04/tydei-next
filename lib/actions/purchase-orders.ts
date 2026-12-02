"use server"

import { revalidatePath } from "next/cache"
import { prisma } from "@/lib/db"
import { requireFacility } from "@/lib/actions/auth"
import { requireCanMutate } from "@/lib/actions/auth-permissions"
import { contractsOwnedByFacility } from "@/lib/actions/contracts-auth"
import {
  createPOSchema,
  poFiltersSchema,
  type CreatePOInput,
  type POFilters,
} from "@/lib/validators/purchase-orders"
import { canTransitionPOStatus } from "@/lib/purchase-orders/status-flow"
import type { POStatus, Prisma } from "@/lib/generated/prisma/client"
import { serialize } from "@/lib/serialize"
import { logAudit } from "@/lib/audit"
import { insensitiveContains } from "@/lib/db/insensitive-equals"

export async function getPurchaseOrders(input: POFilters) {
  const { facility } = await requireFacility()
  const filters = poFiltersSchema.parse(input)

  const conditions: Prisma.PurchaseOrderWhereInput[] = [{ facilityId: facility.id }]

  if (filters.vendorId) conditions.push({ vendorId: filters.vendorId })
  if (filters.status) conditions.push({ status: filters.status })

  const where: Prisma.PurchaseOrderWhereInput = { AND: conditions }
  const page = filters.page ?? 1
  const pageSize = filters.pageSize ?? 20

  const [orders, total] = await Promise.all([
    prisma.purchaseOrder.findMany({
      where,
      include: {
        vendor: { select: { id: true, name: true } },
        contract: { select: { id: true, name: true } },
        _count: { select: { lineItems: true } },
      },
      orderBy: { orderDate: "desc" },
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    prisma.purchaseOrder.count({ where }),
  ])

  return serialize({ orders, total })
}

export async function getPOStats(_facilityId?: string) {
  const { facility } = await requireFacility()

  const facilityWhere: Prisma.PurchaseOrderWhereInput = { facilityId: facility.id }

  const [onAgg, offAgg, statusGroups, totalItemsAgg] = await Promise.all([
    prisma.purchaseOrder.aggregate({
      where: { ...facilityWhere, contractId: { not: null } },
      _sum: { totalCost: true },
      _count: { _all: true },
    }),
    prisma.purchaseOrder.aggregate({
      where: { ...facilityWhere, contractId: null },
      _sum: { totalCost: true },
      _count: { _all: true },
    }),
    prisma.purchaseOrder.groupBy({
      by: ["status"],
      where: facilityWhere,
      _count: { _all: true },
    }),
    prisma.pOLineItem.aggregate({
      where: { purchaseOrder: facilityWhere },
      _sum: { quantity: true },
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

  const onContractSpend = Number(onAgg._sum.totalCost ?? 0)
  const offContractSpend = Number(offAgg._sum.totalCost ?? 0)

  return serialize({
    totalPOs: onAgg._count._all + offAgg._count._all,
    pendingApproval: statusCounts.pending,
    totalValue: onContractSpend + offContractSpend,
    totalItems: Number(totalItemsAgg._sum.quantity ?? 0),
    onContractSpend,
    offContractSpend,
    onContractCount: onAgg._count._all,
    offContractCount: offAgg._count._all,
    statusCounts,
  })
}

export async function getFacilityVendors(_facilityId?: string) {
  const { facility } = await requireFacility()

  const vendors = await prisma.vendor.findMany({
    where: {
      contracts: { some: contractsOwnedByFacility(facility.id) },
    },
    select: { id: true, name: true },
    orderBy: { name: "asc" },
  })

  return serialize(vendors)
}

export async function getPurchaseOrder(id: string) {
  const { facility } = await requireFacility()

  const po = await prisma.purchaseOrder.findUniqueOrThrow({
    where: { id, facilityId: facility.id },
    include: {
      vendor: { select: { id: true, name: true } },
      contract: { select: { id: true, name: true } },
      lineItems: { orderBy: { createdAt: "asc" } },
    },
  })
  return serialize(po)
}

export async function createPurchaseOrder(input: CreatePOInput) {
  const { facility, user } = await requireFacility()
  await requireCanMutate()
  const data = createPOSchema.parse(input)
  const contractIds = new Set<string>()
  if (data.contractId) contractIds.add(data.contractId)
  for (const item of data.lineItems) {
    if (item.contractId) contractIds.add(item.contractId)
  }
  if (contractIds.size > 0) {
    const owned = await prisma.contract.count({
      where: {
        id: { in: Array.from(contractIds) },
        ...contractsOwnedByFacility(facility.id),
      },
    })
    if (owned !== contractIds.size) {
      throw new Error(
        "One or more referenced contracts are not owned by this facility",
      )
    }
  }

  const [vendorContractCount, vendorCogCount] = await Promise.all([
    prisma.contract.count({
      where: {
        AND: [
          contractsOwnedByFacility(facility.id),
          {
            OR: [
              { vendorId: data.vendorId },
              { additionalVendorIds: { has: data.vendorId } },
            ],
          },
        ],
      },
    }),
    prisma.cOGRecord.count({
      where: { facilityId: facility.id, vendorId: data.vendorId },
    }),
  ])
  if (vendorContractCount === 0 && vendorCogCount === 0) {
    throw new Error(
      "Vendor is not associated with this facility — no contract or purchase history found",
    )
  }

  const totalCost = data.lineItems.reduce(
    (sum, item) => sum + item.quantity * item.unitPrice,
    0
  )

  const createOnce = async (attempt: number) => {
    const count = await prisma.purchaseOrder.count({
      where: { facilityId: facility.id },
    })
    const poNumber = `PO-${String(count + 1 + attempt).padStart(5, "0")}`
    const po = await prisma.purchaseOrder.create({
      data: {
        poNumber,
        facilityId: facility.id,
        vendorId: data.vendorId,
        contractId: data.contractId,
        orderDate: new Date(data.orderDate),
        totalCost,
        procedureDate: data.procedureDate ? new Date(data.procedureDate) : null,
        patientMrn: data.patientMrn || null,
        patientInitials: data.patientInitials || null,
        billToAddress: data.billToAddress || null,
        paymentTerms: data.paymentTerms || null,
        departmentCode: data.departmentCode || null,
        glCode: data.glCode || null,
        specialInstructions: data.specialInstructions || null,
        notes: data.notes || null,
        status: data.submit ? "sent" : "draft",
        isOffContract: !data.contractId,
        lineItems: {
          create: data.lineItems.map((item) => ({
            sku: item.sku,
            inventoryDescription: item.inventoryDescription,
            vendorItemNo: item.vendorItemNo,
            manufacturerNo: item.manufacturerNo,
            quantity: item.quantity,
            unitPrice: item.unitPrice,
            extendedPrice: item.quantity * item.unitPrice,
            uom: item.uom,
            isOffContract: item.isOffContract,
            contractId: item.contractId,
            lotNumber: item.lotNumber || null,
            serialNumber: item.serialNumber || null,
          })),
        },
      },
      include: { lineItems: true },
    })
    return { po, poNumber }
  }

  let created: Awaited<ReturnType<typeof createOnce>> | undefined
  for (let attempt = 0; attempt < 3 && !created; attempt++) {
    try {
      created = await createOnce(attempt)
    } catch (err) {
      const isUniqueCollision =
        err !== null &&
        typeof err === "object" &&
        "code" in err &&
        (err as { code?: unknown }).code === "P2002"
      if (!isUniqueCollision || attempt >= 2) throw err
    }
  }
  if (!created) throw new Error("Failed to allocate a PO number")
  const { po, poNumber } = created

  await logAudit({
    userId: user.id,
    action: "purchaseOrder.created",
    entityType: "purchaseOrder",
    entityId: po.id,
    metadata: { poNumber, lineItemCount: data.lineItems.length, totalCost },
  })

  revalidatePath("/dashboard/purchase-orders")

  return serialize(po)
}

export async function updatePOStatus(id: string, status: POStatus) {
  const { facility, user } = await requireFacility()
  await requireCanMutate()

  const current = await prisma.purchaseOrder.findUniqueOrThrow({
    where: { id, facilityId: facility.id },
    select: { status: true },
  })
  if (!canTransitionPOStatus(current.status, status)) {
    throw new Error(
      `Invalid status transition: ${current.status} → ${status}`,
    )
  }

  await prisma.purchaseOrder.update({
    where: { id, facilityId: facility.id },
    data: { status },
  })

  await logAudit({
    userId: user.id,
    action: `purchaseOrder.${status}`,
    entityType: "purchaseOrder",
    entityId: id,
  })

  revalidatePath("/dashboard/purchase-orders")
  revalidatePath(`/dashboard/purchase-orders/${id}`)
}

export async function searchProducts(input: {
  facilityId?: string
  query: string
  vendorId?: string
}) {
  const { facility } = await requireFacility()
  const facilityId = facility.id
  const { query, vendorId } = input

  if (!query || query.length < 2) return []

  const conditions: Prisma.PricingFileWhereInput[] = [
    { facilityId },
    {
      OR: [
        { productDescription: insensitiveContains(query) },
        { vendorItemNo: insensitiveContains(query) },
      ],
    },
  ]
  if (vendorId) conditions.push({ vendorId })

  const results = await prisma.pricingFile.findMany({
    where: { AND: conditions },
    select: {
      id: true,
      vendorItemNo: true,
      productDescription: true,
      contractPrice: true,
      listPrice: true,
      uom: true,
      vendorId: true,
    },
    take: 20,
  })

  return serialize(results.map((r) => ({
    id: r.id,
    vendorItemNo: r.vendorItemNo,
    description: r.productDescription,
    contractPrice: r.contractPrice ? Number(r.contractPrice) : null,
    listPrice: r.listPrice ? Number(r.listPrice) : null,
    uom: r.uom,
    vendorId: r.vendorId,
  })))
}
