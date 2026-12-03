import { prisma } from "@/lib/db"
import { contractsOwnedByFacilities } from "@/lib/actions/contracts-auth"
import {
  calculateComplianceRate,
  type ComplianceContract,
  type CompliancePurchase,
  type ComplianceRateResult,
} from "@/lib/contracts/compliance"
import {
  contractVendorIds,
  contractsCoveringVendorsWhere,
} from "@/lib/contracts/contract-vendor-ids"
import { cogFacilityWhere } from "@/lib/contracts/contract-facility-scope"
import { engineEligibleContractWhere } from "@/lib/contracts/lifecycle-status"
import { normalizeSku } from "@/lib/contracts/normalize-sku"
import {
  poLinesForContract,
  unlinkedPOLineSkuKeys,
} from "@/lib/contracts/po-compliance-lines"
import {
  loadContractPricesBySku,
  loadPOContracts,
} from "@/lib/purchase-orders/line-contracts"
import { poLineSkuKey } from "@/lib/purchase-orders/resolve-line-contract"
import { PO_COMMITTED_STATUSES } from "@/lib/purchase-orders/status-flow"

export interface POComplianceContractInput {
  id: string
  name: string
  vendorId: string
  additionalVendorIds?: string[] | null
  effectiveDate: Date
  expirationDate: Date
  pricingItems: readonly { vendorItemNo: string; unitPrice: unknown }[]
}

export async function loadContractPOCompliance(
  contract: POComplianceContractInput,
  facilityIds: readonly string[],
  asOf: Date = new Date(),
): Promise<ComplianceRateResult> {
  const priceByItem = new Map<string, number>()
  for (const item of contract.pricingItems) {
    priceByItem.set(normalizeSku(item.vendorItemNo), Number(item.unitPrice))
  }
  const approvedItems = new Set(priceByItem.keys())
  const complianceContract: ComplianceContract = {
    id: contract.id,
    vendorId: contract.vendorId,
    effectiveDate: contract.effectiveDate,
    expirationDate: contract.expirationDate,
    approvedItems,
    priceByItem,
  }

  const vendorIds = contractVendorIds(contract)

  const vendorPoLines = await prisma.pOLineItem.findMany({
    where: {
      purchaseOrder: {
        ...cogFacilityWhere(facilityIds),
        vendorId: { in: vendorIds },
        status: { in: [...PO_COMMITTED_STATUSES] },
      },
    },
    select: {
      vendorItemNo: true,
      sku: true,
      unitPrice: true,
      contractId: true,
      purchaseOrder: { select: { orderDate: true, contractId: true } },
    },
  })
  const lines = vendorPoLines.map((l) => ({
    lineContractId: l.contractId,
    poContractId: l.purchaseOrder.contractId,
    vendorItemNo: l.vendorItemNo,
    sku: l.sku,
    unitPrice: Number(l.unitPrice),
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

  const purchases: CompliancePurchase[] = poLinesForContract({
    contractId: contract.id,
    candidatesBySku,
    lines,
  }).map((l) => ({
    vendorId: contract.vendorId,
    vendorItemNo: poLineSkuKey(l),
    unitPrice: l.unitPrice,
    purchaseDate: l.orderDate,
  }))

  return calculateComplianceRate(purchases, [complianceContract], asOf)
}
