"use server"

import { prisma } from "@/lib/db"
import { requireFacility } from "@/lib/actions/auth"
import { contractOwnershipWhere } from "@/lib/actions/contracts-auth"
import {
  calculateComplianceRate,
  calculateMarketShare,
  type CompliancePurchase,
  type ComplianceContract,
  type MarketShareResult,
} from "@/lib/contracts/compliance"
import {
  analyzePriceDiscrepancies,
  type ContractPriceLookup,
  type InvoiceLineForVariance,
} from "@/lib/contracts/price-variance"
import { serialize } from "@/lib/serialize"
import { canonicalizeCategoryName } from "@/lib/contracts/category-canonical"
import { contractVendorIds } from "@/lib/contracts/contract-vendor-ids"
import {
  cogFacilityWhere,
  contractAccrualFacilityIds,
} from "@/lib/contracts/contract-facility-scope"

export async function getContractInsights(contractId: string) {
  const { facility } = await requireFacility()

  const contract = await prisma.contract.findFirstOrThrow({
    where: contractOwnershipWhere(contractId, facility.id),
    include: {
      pricingItems: true,
      purchaseOrders: {
        include: { lineItems: true },
      },
      productCategory: { select: { name: true } },
      contractCategories: {
        include: { productCategory: { select: { name: true } } },
      },
      contractFacilities: { select: { facilityId: true } },
    },
  })
  const spendFacilityWhere = cogFacilityWhere(
    contractAccrualFacilityIds(contract, facility.id),
  )

  const priceMap = new Map<string, number>()
  for (const item of contract.pricingItems) {
    priceMap.set(item.vendorItemNo, Number(item.unitPrice))
  }
  const approvedItems = new Set(
    contract.pricingItems.map((p) => p.vendorItemNo),
  )
  const complianceContract: ComplianceContract = {
    id: contract.id,
    vendorId: contract.vendorId,
    effectiveDate: contract.effectiveDate,
    expirationDate: contract.expirationDate,
    approvedItems,
    priceByItem: priceMap,
  }

  const vendorIds = contractVendorIds(contract)

  const poLines = await prisma.pOLineItem.findMany({
    where: {
      purchaseOrder: {
        ...spendFacilityWhere,
        vendorId: { in: vendorIds },
      },
    },
    include: { purchaseOrder: { select: { orderDate: true } } },
  })

  const purchases: CompliancePurchase[] = poLines.map((l) => ({
    vendorId: contract.vendorId,
    vendorItemNo: l.vendorItemNo ?? "",
    unitPrice: Number(l.unitPrice),
    purchaseDate: l.purchaseOrder?.orderDate ?? contract.effectiveDate,
  }))

  const compliance = calculateComplianceRate(
    purchases,
    [complianceContract],
    new Date(),
  )

  const invoiceLines = await prisma.invoiceLineItem.findMany({
    where: {
      vendorItemNo: { in: contract.pricingItems.map((p) => p.vendorItemNo) },
      invoice: { ...spendFacilityWhere, vendorId: { in: vendorIds } },
    },
    select: {
      id: true,
      vendorItemNo: true,
      invoicePrice: true,
      invoiceQuantity: true,
    },
  })
  const priceLookup: ContractPriceLookup = new Map()
  for (const item of contract.pricingItems) {
    priceLookup.set(`${contract.id}::${item.vendorItemNo}`, Number(item.unitPrice))
  }
  const varianceLines: InvoiceLineForVariance[] = invoiceLines
    .filter((l): l is typeof l & { vendorItemNo: string } => l.vendorItemNo != null)
    .map((l) => ({
      id: l.id,
      contractId: contract.id,
      vendorItemNo: l.vendorItemNo,
      actualPrice: Number(l.invoicePrice),
      quantity: l.invoiceQuantity,
    }))
  const priceVariance = analyzePriceDiscrepancies(varianceLines, priceLookup)

  let marketShare: (MarketShareResult & { scope?: "categoryScoped" | "vendorTotal" }) | null = null
  const contractCategoryNames = Array.from(
    new Set(
      [
        contract.productCategory?.name ?? null,
        ...contract.contractCategories.map((cc) => cc.productCategory.name),
      ].filter((n): n is string => !!n),
    ),
  )
  const wantedCanonical = new Set(
    contractCategoryNames.map(canonicalizeCategoryName).filter(Boolean),
  )
  const distinctCogCategories = wantedCanonical.size > 0
    ? await prisma.cOGRecord.findMany({
        where: {
          ...spendFacilityWhere,
          category: { not: null },
        },
        distinct: ["category"],
        select: { category: true },
      })
    : []
  const categoryNames = Array.from(
    new Set([
      ...contractCategoryNames,
      ...distinctCogCategories
        .map((r) => r.category)
        .filter((c): c is string => !!c)
        .filter((c) => wantedCanonical.has(canonicalizeCategoryName(c))),
    ]),
  )
  if (categoryNames.length > 0) {
    const [vendorAgg, categoryAgg] = await Promise.all([
      prisma.cOGRecord.aggregate({
        where: {
          ...spendFacilityWhere,
          vendorId: contract.vendorId,
          category: { in: categoryNames },
        },
        _sum: { extendedPrice: true },
      }),
      prisma.cOGRecord.aggregate({
        where: {
          ...spendFacilityWhere,
          category: { in: categoryNames },
        },
        _sum: { extendedPrice: true },
      }),
    ])
    marketShare = {
      ...calculateMarketShare(
        Number(vendorAgg._sum.extendedPrice ?? 0),
        Number(categoryAgg._sum.extendedPrice ?? 0),
        contract.marketShareCommitment != null
          ? Number(contract.marketShareCommitment)
          : null,
      ),
      scope: "categoryScoped" as const,
    }
  }

  const vendorTotalFallbackNeeded =
    marketShare !== null && marketShare.currentMarketShare === 0
  const vendorTotalFallbackEligible =
    categoryNames.length === 0 && contract.vendorId !== null
  if ((vendorTotalFallbackNeeded || vendorTotalFallbackEligible) && contract.vendorId !== null) {
    const [vendorAllAgg, facilityAllAgg] = await Promise.all([
      prisma.cOGRecord.aggregate({
        where: { ...spendFacilityWhere, vendorId: contract.vendorId },
        _sum: { extendedPrice: true },
      }),
      prisma.cOGRecord.aggregate({
        where: spendFacilityWhere,
        _sum: { extendedPrice: true },
      }),
    ])
    const vendorTotal = Number(vendorAllAgg._sum.extendedPrice ?? 0)
    const facilityTotal = Number(facilityAllAgg._sum.extendedPrice ?? 0)
    if (vendorTotal > 0 && facilityTotal > 0) {
      marketShare = {
        ...calculateMarketShare(
          vendorTotal,
          facilityTotal,
          contract.marketShareCommitment != null
            ? Number(contract.marketShareCommitment)
            : null,
        ),
        scope: "vendorTotal" as const,
      }
    }
  }

  return serialize({
    compliance,
    priceVariance: {
      totalLines: priceVariance.totalLines,
      overchargeTotal: priceVariance.overchargeTotal,
      underchargeTotal: priceVariance.underchargeTotal,
      bySeverity: priceVariance.bySeverity,
    },
    marketShare,
    contractType: contract.contractType,
  })
}
