import { prisma } from "@/lib/db"
import type { Prisma } from "@/lib/generated/prisma/client"
import { contractsOwnedByFacility } from "@/lib/actions/contracts-auth"
import { engineEligibleContractOnDateWhere } from "@/lib/contracts/lifecycle-status"
import {
  facilityPOContractWhere,
  resolvePOLineContracts,
} from "@/lib/purchase-orders/line-contracts"
import { poLineItemNumber } from "@/lib/purchase-orders/resolve-line-contract"

const LEGACY_EXCEPTION_SUFFIX = / \(Exception\)$/

export type POOrigin = "facility" | "vendor"

export interface RelinkedPurchaseOrder {
  id: string
  poNumber: string
  status: string
  origin: POOrigin
  lineCount: number
  onContractLinesBefore: number
  onContractLinesAfter: number
  ambiguousLinesAfter: number
  contractIdBefore: string | null
  contractIdAfter: string | null
  isOffContractBefore: boolean
  isOffContractAfter: boolean
  changed: boolean
}

export function relinkContractWhere(
  origin: POOrigin,
  facilityId: string,
  vendorId: string,
  orderDate: Date,
): Prisma.ContractWhereInput {
  if (origin === "facility") {
    return facilityPOContractWhere(facilityId, vendorId, orderDate)
  }
  return {
    AND: [
      { vendorId },
      contractsOwnedByFacility(facilityId),
      engineEligibleContractOnDateWhere(orderDate),
    ],
  }
}

export function purchaseOrderOrigin(
  createdAuditMetadata: readonly unknown[],
): POOrigin {
  if (createdAuditMetadata.length === 0) return "vendor"
  const fromVendor = createdAuditMetadata.some(
    (m) =>
      m !== null &&
      typeof m === "object" &&
      (m as Record<string, unknown>).source === "vendor",
  )
  return fromVendor ? "vendor" : "facility"
}

export async function relinkFacilityPurchaseOrders(
  facilityId: string,
  options: { apply: false } | { apply: true; actorUserId: string },
): Promise<RelinkedPurchaseOrder[]> {
  const orders = await prisma.purchaseOrder.findMany({
    where: { facilityId, status: { not: "cancelled" } },
    select: {
      id: true,
      poNumber: true,
      status: true,
      vendorId: true,
      orderDate: true,
      contractId: true,
      isOffContract: true,
      lineItems: {
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        select: {
          id: true,
          sku: true,
          vendorItemNo: true,
          inventoryDescription: true,
          unitPrice: true,
          isOffContract: true,
          contractId: true,
        },
      },
    },
    orderBy: [{ orderDate: "asc" }, { createdAt: "asc" }, { id: "asc" }],
  })

  const createdRows =
    orders.length === 0
      ? []
      : await prisma.auditLog.findMany({
          where: {
            entityType: "purchaseOrder",
            action: "purchaseOrder.created",
            entityId: { in: orders.map((o) => o.id) },
          },
          select: { entityId: true, metadata: true },
        })
  const createdMetadata = new Map<string, unknown[]>()
  for (const row of createdRows) {
    if (!row.entityId) continue
    const list = createdMetadata.get(row.entityId) ?? []
    list.push(row.metadata)
    createdMetadata.set(row.entityId, list)
  }

  const results: RelinkedPurchaseOrder[] = []
  for (const po of orders) {
    const origin = purchaseOrderOrigin(createdMetadata.get(po.id) ?? [])
    const resolved = await resolvePOLineContracts(
      prisma,
      relinkContractWhere(origin, facilityId, po.vendorId, po.orderDate),
      po.lineItems.map((li) => ({
        sku: li.sku,
        vendorItemNo: li.vendorItemNo,
        unitPrice: Number(li.unitPrice),
        contractId: li.contractId,
        poContractId: po.contractId,
      })),
      po.orderDate,
    )
    const lineUpdates = po.lineItems.flatMap((li, index) => {
      const next = resolved.lines[index]
      const itemNo = poLineItemNumber(li)
      const description = next.isOffContract
        ? li.inventoryDescription
        : li.inventoryDescription.replace(LEGACY_EXCEPTION_SUFFIX, "")
      const same =
        li.contractId === next.contractId &&
        li.isOffContract === next.isOffContract &&
        li.vendorItemNo === itemNo &&
        li.inventoryDescription === description
      return same
        ? []
        : [
            {
              id: li.id,
              data: {
                contractId: next.contractId,
                isOffContract: next.isOffContract,
                vendorItemNo: itemNo,
                inventoryDescription: description,
              },
            },
          ]
    })
    const headerChanged =
      po.contractId !== resolved.summary.contractId ||
      po.isOffContract !== resolved.summary.isOffContract
    const changed = headerChanged || lineUpdates.length > 0

    if (options.apply && changed) {
      const actorUserId = options.actorUserId
      await prisma.$transaction(async (tx) => {
        for (const update of lineUpdates) {
          await tx.pOLineItem.update({
            where: { id: update.id, purchaseOrderId: po.id },
            data: update.data,
          })
        }
        await tx.purchaseOrder.update({
          where: { id: po.id, facilityId },
          data: {
            contractId: resolved.summary.contractId,
            isOffContract: resolved.summary.isOffContract,
          },
        })
        await tx.auditLog.create({
          data: {
            userId: actorUserId,
            action: "purchaseOrder.relinked",
            entityType: "purchaseOrder",
            entityId: po.id,
            metadata: {
              poNumber: po.poNumber,
              source: "relink-script",
              origin,
              contractIdBefore: po.contractId,
              contractIdAfter: resolved.summary.contractId,
              isOffContractBefore: po.isOffContract,
              isOffContractAfter: resolved.summary.isOffContract,
              contractIds: resolved.summary.contractIds,
              lines: lineUpdates.map((u) => {
                const before = po.lineItems.find((li) => li.id === u.id)
                return {
                  id: u.id,
                  contractIdBefore: before?.contractId ?? null,
                  contractIdAfter: u.data.contractId,
                  isOffContractBefore: before?.isOffContract ?? null,
                  isOffContractAfter: u.data.isOffContract,
                  descriptionChanged:
                    before?.inventoryDescription !== u.data.inventoryDescription,
                }
              }),
            },
          },
        })
      })
    }

    results.push({
      id: po.id,
      poNumber: po.poNumber,
      status: po.status,
      origin,
      lineCount: po.lineItems.length,
      onContractLinesBefore: po.lineItems.filter((li) => !li.isOffContract).length,
      onContractLinesAfter: resolved.lines.filter((l) => l.contractId !== null).length,
      ambiguousLinesAfter: resolved.lines.filter(
        (l) => l.ambiguousContractIds.length > 0,
      ).length,
      contractIdBefore: po.contractId,
      contractIdAfter: resolved.summary.contractId,
      isOffContractBefore: po.isOffContract,
      isOffContractAfter: resolved.summary.isOffContract,
      changed,
    })
  }
  return results
}
