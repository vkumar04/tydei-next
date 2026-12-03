import { prisma } from "@/lib/db"
import {
  facilityPOContractWhere,
  resolvePOLineContracts,
} from "@/lib/purchase-orders/line-contracts"
import { poLineItemNumber } from "@/lib/purchase-orders/resolve-line-contract"

const LEGACY_EXCEPTION_SUFFIX = / \(Exception\)$/

export interface RelinkedPurchaseOrder {
  id: string
  poNumber: string
  status: string
  lineCount: number
  onContractLinesBefore: number
  onContractLinesAfter: number
  contractIdBefore: string | null
  contractIdAfter: string | null
  isOffContractBefore: boolean
  isOffContractAfter: boolean
  changed: boolean
}

export async function relinkFacilityPurchaseOrders(
  facilityId: string,
  apply: boolean,
): Promise<RelinkedPurchaseOrder[]> {
  const orders = await prisma.purchaseOrder.findMany({
    where: { facilityId },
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

  const results: RelinkedPurchaseOrder[] = []
  for (const po of orders) {
    const resolved = await resolvePOLineContracts(
      prisma,
      facilityPOContractWhere(facilityId, po.vendorId, po.orderDate),
      po.lineItems.map((li) => ({
        sku: li.sku,
        vendorItemNo: li.vendorItemNo,
        unitPrice: Number(li.unitPrice),
        contractId: li.contractId,
      })),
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

    if (apply && changed) {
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
      })
    }

    results.push({
      id: po.id,
      poNumber: po.poNumber,
      status: po.status,
      lineCount: po.lineItems.length,
      onContractLinesBefore: po.lineItems.filter((li) => !li.isOffContract).length,
      onContractLinesAfter: resolved.lines.filter((l) => !l.isOffContract).length,
      contractIdBefore: po.contractId,
      contractIdAfter: resolved.summary.contractId,
      isOffContractBefore: po.isOffContract,
      isOffContractAfter: resolved.summary.isOffContract,
      changed,
    })
  }
  return results
}
