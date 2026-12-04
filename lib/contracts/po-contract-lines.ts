import { prisma } from "@/lib/db"
import { contractsOwnedByFacilities } from "@/lib/actions/contracts-auth"
import { contractsCoveringVendorsWhere } from "@/lib/contracts/contract-vendor-ids"
import { cogFacilityWhere } from "@/lib/contracts/contract-facility-scope"
import { engineEligibleContractWhere } from "@/lib/contracts/lifecycle-status"
import {
  poLineAttribution,
  poLineCountsForRebate,
  unlinkedPOLineSkuKeys,
  type POComplianceLine,
  type POLineAttribution,
} from "@/lib/contracts/po-compliance-lines"
import {
  loadContractPricesBySku,
  loadPOContracts,
} from "@/lib/purchase-orders/line-contracts"
import type { POStatus } from "@/lib/generated/prisma/client"
import {
  PO_COMMITTED_STATUSES,
  PO_REBATE_STATUSES,
} from "@/lib/purchase-orders/status-flow"

export interface POLineContractScope {
  contract: {
    id: string
    name: string
    effectiveDate: Date
    expirationDate: Date
  }
  vendorIds: readonly string[]
  facilityIds: readonly string[]
  orderDateFrom?: Date
  orderDateTo?: Date
  statuses?: readonly POStatus[]
}

export interface AttributedPOLine extends POComplianceLine {
  purchaseOrderId: string
  extendedPrice: number
  attribution: POLineAttribution
}

export async function loadAttributedPOLines(
  scope: POLineContractScope,
): Promise<AttributedPOLine[]> {
  const { contract, vendorIds, facilityIds } = scope
  if (vendorIds.length === 0 || facilityIds.length === 0) return []

  const orderDate =
    scope.orderDateFrom || scope.orderDateTo
      ? {
          ...(scope.orderDateFrom ? { gte: scope.orderDateFrom } : {}),
          ...(scope.orderDateTo ? { lte: scope.orderDateTo } : {}),
        }
      : undefined

  const rows = await prisma.pOLineItem.findMany({
    where: {
      purchaseOrder: {
        ...cogFacilityWhere(facilityIds),
        vendorId: { in: [...vendorIds] },
        status: { in: [...(scope.statuses ?? PO_COMMITTED_STATUSES)] },
        ...(orderDate ? { orderDate } : {}),
      },
    },
    select: {
      vendorItemNo: true,
      sku: true,
      unitPrice: true,
      extendedPrice: true,
      contractId: true,
      purchaseOrderId: true,
      purchaseOrder: { select: { orderDate: true, contractId: true } },
    },
  })
  const lines = rows.map((l) => ({
    purchaseOrderId: l.purchaseOrderId,
    lineContractId: l.contractId,
    poContractId: l.purchaseOrder.contractId,
    vendorItemNo: l.vendorItemNo,
    sku: l.sku,
    unitPrice: Number(l.unitPrice),
    extendedPrice: Number(l.extendedPrice),
    orderDate: l.purchaseOrder.orderDate,
  }))

  const unlinkedKeys = unlinkedPOLineSkuKeys(lines)
  let candidatesBySku: Awaited<ReturnType<typeof loadContractPricesBySku>> =
    new Map()
  if (unlinkedKeys.length > 0) {
    const siblings = await loadPOContracts(prisma, {
      AND: [
        contractsOwnedByFacilities([...facilityIds]),
        contractsCoveringVendorsWhere(vendorIds),
        engineEligibleContractWhere(),
        { id: { not: contract.id } },
      ],
    })
    candidatesBySku = await loadContractPricesBySku(
      prisma,
      [
        {
          id: contract.id,
          name: contract.name,
          effectiveDate: contract.effectiveDate,
          expirationDate: contract.expirationDate,
        },
        ...siblings,
      ],
      unlinkedKeys,
    )
  }

  return lines.map((line) => ({
    ...line,
    attribution: poLineAttribution(line, candidatesBySku),
  }))
}

export interface ContractPurchaseOrder {
  id: string
  orderDate: Date
  spend: number
}

export async function loadContractPurchaseOrders(
  scope: POLineContractScope,
): Promise<ContractPurchaseOrder[]> {
  const lines = await loadAttributedPOLines({
    ...scope,
    statuses: PO_REBATE_STATUSES,
  })
  const byPO = new Map<string, ContractPurchaseOrder>()
  for (const line of lines) {
    if (!poLineCountsForRebate(line.attribution, scope.contract.id)) continue
    const po = byPO.get(line.purchaseOrderId) ?? {
      id: line.purchaseOrderId,
      orderDate: line.orderDate,
      spend: 0,
    }
    po.spend += line.extendedPrice
    byPO.set(line.purchaseOrderId, po)
  }
  return Array.from(byPO.values())
}
