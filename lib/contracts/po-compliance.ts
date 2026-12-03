import {
  calculateComplianceRate,
  type ComplianceContract,
  type CompliancePurchase,
  type ComplianceRateResult,
} from "@/lib/contracts/compliance"
import { contractVendorIds } from "@/lib/contracts/contract-vendor-ids"
import { normalizeSku } from "@/lib/contracts/normalize-sku"
import { loadAttributedPOLines } from "@/lib/contracts/po-contract-lines"
import { poLineCountsForCompliance } from "@/lib/contracts/po-compliance-lines"
import { poLineSkuKey } from "@/lib/purchase-orders/resolve-line-contract"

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

  const lines = await loadAttributedPOLines({
    contract,
    vendorIds,
    facilityIds,
  })

  const purchases: CompliancePurchase[] = lines
    .filter((l) => poLineCountsForCompliance(l.attribution, contract.id))
    .map((l) => ({
      vendorId: contract.vendorId,
      vendorItemNo: poLineSkuKey(l),
      unitPrice: l.unitPrice,
      purchaseDate: l.orderDate,
    }))

  return calculateComplianceRate(purchases, [complianceContract], asOf)
}
