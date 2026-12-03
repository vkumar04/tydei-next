"use server"

import { revalidatePath } from "next/cache"
import { prisma } from "@/lib/db"
import { requireFacility } from "@/lib/actions/auth"
import { requireCanMutate } from "@/lib/actions/auth-permissions"
import { contractsOwnedByFacility } from "@/lib/actions/contracts-auth"
import {
  createPOSchema,
  poFiltersSchema,
  updateDraftPOSchema,
  type CreatePOInput,
  type POFilters,
  type POLineItemInput,
  type UpdateDraftPOInput,
} from "@/lib/validators/purchase-orders"
import {
  PO_COMMITTED_STATUSES,
  canTransitionPOStatus,
} from "@/lib/purchase-orders/status-flow"
import type { POStatus, Prisma } from "@/lib/generated/prisma/client"
import { serialize } from "@/lib/serialize"
import { logAudit } from "@/lib/audit"
import { insensitiveContains } from "@/lib/db/insensitive-equals"
import { contractsCoveringVendorsWhere } from "@/lib/contracts/contract-vendor-ids"
import {
  assertPOLinesUnambiguous,
  facilityPOContractWhere,
  loadPOContracts,
  loadStoredLineContractPrices,
  resolvePOLineContracts,
  type ResolvedPOLineContract,
} from "@/lib/purchase-orders/line-contracts"
import { poLineItemNumber } from "@/lib/purchase-orders/resolve-line-contract"
import {
  findCogProductCandidates,
  findPOProducts,
  pricingFileCandidates,
  type POProductResult,
} from "@/lib/purchase-orders/product-search"
import { isRetiredVendorName } from "@/lib/vendors/retired-vendor"

const PRODUCT_SEARCH_LIMIT = 20

function parseOrderDate(value: string | undefined): Date {
  const parsed = value ? new Date(value) : new Date()
  return Number.isNaN(parsed.getTime()) ? new Date() : parsed
}

function lineItemRows(
  items: readonly POLineItemInput[],
  resolved: readonly ResolvedPOLineContract[],
) {
  return items.map((item, index) => ({
    sku: item.sku?.trim() || null,
    inventoryDescription: item.inventoryDescription,
    vendorItemNo: poLineItemNumber(item),
    manufacturerNo: item.manufacturerNo,
    quantity: item.quantity,
    unitPrice: item.unitPrice,
    extendedPrice: item.quantity * item.unitPrice,
    uom: item.uom,
    isOffContract: resolved[index].isOffContract,
    contractId: resolved[index].contractId,
    lotNumber: item.lotNumber || null,
    serialNumber: item.serialNumber || null,
  }))
}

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
      orderBy: [{ orderDate: "desc" }, { createdAt: "desc" }, { id: "desc" }],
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
  const committedWhere: Prisma.PurchaseOrderWhereInput = {
    facilityId: facility.id,
    status: { in: [...PO_COMMITTED_STATUSES] },
  }

  const [lineGroups, orderGroups] = await Promise.all([
    prisma.pOLineItem.groupBy({
      by: ["isOffContract"],
      where: { purchaseOrder: committedWhere },
      _sum: { extendedPrice: true, quantity: true },
    }),
    prisma.purchaseOrder.groupBy({
      by: ["status", "isOffContract"],
      where: facilityWhere,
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
  let allCount = 0
  let listOnContractCount = 0
  let listOffContractCount = 0
  let onContractCount = 0
  let offContractCount = 0
  for (const g of orderGroups) {
    const count = g._count._all
    statusCounts[g.status] += count
    allCount += count
    if (g.isOffContract) listOffContractCount += count
    else listOnContractCount += count
    if (g.status === "cancelled") continue
    if (g.isOffContract) offContractCount += count
    else onContractCount += count
  }

  let onContractSpend = 0
  let offContractSpend = 0
  let totalItems = 0
  for (const g of lineGroups) {
    const spend = Number(g._sum.extendedPrice ?? 0)
    totalItems += Number(g._sum.quantity ?? 0)
    if (g.isOffContract) offContractSpend += spend
    else onContractSpend += spend
  }

  return serialize({
    totalPOs: allCount - statusCounts.cancelled,
    allCount,
    pendingApproval: statusCounts.pending,
    totalValue: onContractSpend + offContractSpend,
    totalItems,
    onContractSpend,
    offContractSpend,
    onContractCount,
    offContractCount,
    listOnContractCount,
    listOffContractCount,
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

  return serialize(vendors.filter((v) => !isRetiredVendorName(v.name)))
}

export async function getPurchaseOrder(id: string) {
  const { facility } = await requireFacility()

  const po = await prisma.purchaseOrder.findUniqueOrThrow({
    where: { id, facilityId: facility.id },
    include: {
      vendor: { select: { id: true, name: true } },
      contract: { select: { id: true, name: true } },
      acknowledgedBy: { select: { name: true } },
      fulfilledBy: { select: { name: true } },
      lineItems: {
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        include: { contract: { select: { id: true, name: true } } },
      },
    },
  })
  const contractPrices = await loadStoredLineContractPrices(
    prisma,
    po.lineItems,
    po.orderDate,
  )
  return serialize({
    ...po,
    lineItems: po.lineItems.map((li, index) => ({
      ...li,
      contractPrice: contractPrices[index],
    })),
  })
}

export async function createPurchaseOrder(input: CreatePOInput) {
  const { facility, user } = await requireFacility()
  await requireCanMutate()
  const data = createPOSchema.parse(input)

  const [vendorContractCount, vendorCogCount] = await Promise.all([
    prisma.contract.count({
      where: {
        AND: [
          contractsOwnedByFacility(facility.id),
          contractsCoveringVendorsWhere([data.vendorId]),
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

  const orderDate = new Date(data.orderDate)
  const resolved = await resolvePOLineContracts(
    prisma,
    facilityPOContractWhere(facility.id, data.vendorId, orderDate),
    data.lineItems,
    orderDate,
  )
  assertPOLinesUnambiguous(data.lineItems, resolved.lines)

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
        contractId: resolved.summary.contractId,
        orderDate,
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
        isOffContract: resolved.summary.isOffContract,
        lineItems: {
          create: lineItemRows(data.lineItems, resolved.lines),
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
    metadata: {
      poNumber,
      lineItemCount: data.lineItems.length,
      totalCost,
      contractIds: resolved.summary.contractIds,
      status: po.status,
    },
  })

  revalidatePath("/dashboard/purchase-orders")

  return serialize(po)
}

export async function updateDraftPurchaseOrder(
  id: string,
  input: UpdateDraftPOInput,
) {
  const { facility, user } = await requireFacility()
  await requireCanMutate()
  const data = updateDraftPOSchema.parse(input)

  const current = await prisma.purchaseOrder.findUniqueOrThrow({
    where: { id, facilityId: facility.id },
    select: { status: true, vendorId: true, poNumber: true },
  })
  if (current.status !== "draft") {
    throw new Error("Only a draft purchase order can be edited")
  }

  const orderDate = new Date(data.orderDate)
  const resolved = await resolvePOLineContracts(
    prisma,
    facilityPOContractWhere(facility.id, current.vendorId, orderDate),
    data.lineItems,
    orderDate,
  )
  assertPOLinesUnambiguous(data.lineItems, resolved.lines)
  const totalCost = data.lineItems.reduce(
    (sum, item) => sum + item.quantity * item.unitPrice,
    0,
  )
  const nextStatus: POStatus = data.submit ? "sent" : "draft"

  const po = await prisma.$transaction(async (tx) => {
    const claimed = await tx.purchaseOrder.updateMany({
      where: { id, facilityId: facility.id, status: "draft" },
      data: {
        contractId: resolved.summary.contractId,
        isOffContract: resolved.summary.isOffContract,
        orderDate,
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
        status: nextStatus,
      },
    })
    if (claimed.count !== 1) {
      throw new Error("Only a draft purchase order can be edited")
    }
    await tx.pOLineItem.deleteMany({
      where: { purchaseOrderId: id, purchaseOrder: { facilityId: facility.id } },
    })
    await tx.pOLineItem.createMany({
      data: lineItemRows(data.lineItems, resolved.lines).map((line) => ({
        ...line,
        purchaseOrderId: id,
      })),
    })
    return tx.purchaseOrder.findUniqueOrThrow({
      where: { id, facilityId: facility.id },
      include: { lineItems: true },
    })
  })

  await logAudit({
    userId: user.id,
    action: data.submit ? "purchaseOrder.sent" : "purchaseOrder.updated",
    entityType: "purchaseOrder",
    entityId: id,
    metadata: {
      poNumber: current.poNumber,
      lineItemCount: data.lineItems.length,
      totalCost,
      contractIds: resolved.summary.contractIds,
      status: nextStatus,
    },
  })

  revalidatePath("/dashboard/purchase-orders")
  revalidatePath(`/dashboard/purchase-orders/${id}`)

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
  orderDate?: string
}): Promise<POProductResult[]> {
  const { facility } = await requireFacility()
  const facilityId = facility.id
  const query = typeof input.query === "string" ? input.query.trim() : ""
  const vendorId = typeof input.vendorId === "string" ? input.vendorId : ""

  if (query.length < 2 || !vendorId) return []

  const orderDate = parseOrderDate(
    typeof input.orderDate === "string" ? input.orderDate : undefined,
  )

  const [contracts, pricingFiles, cogCandidates] = await Promise.all([
    loadPOContracts(prisma, facilityPOContractWhere(facilityId, vendorId, orderDate)),
    prisma.pricingFile.findMany({
      where: {
        AND: [
          { facilityId },
          { vendorId },
          {
            OR: [
              { productDescription: insensitiveContains(query) },
              { vendorItemNo: insensitiveContains(query) },
            ],
          },
        ],
      },
      select: {
        id: true,
        vendorItemNo: true,
        productDescription: true,
        contractPrice: true,
        listPrice: true,
        uom: true,
        category: true,
      },
      orderBy: [{ vendorItemNo: "asc" }, { id: "asc" }],
      take: PRODUCT_SEARCH_LIMIT,
    }),
    findCogProductCandidates({
      facilityId,
      vendorId,
      query,
      limit: PRODUCT_SEARCH_LIMIT,
    }),
  ])

  const results = await findPOProducts({
    contracts,
    query,
    offContract: [...pricingFileCandidates(pricingFiles), ...cogCandidates],
    limit: PRODUCT_SEARCH_LIMIT,
    orderDate,
  })

  return serialize(results)
}
