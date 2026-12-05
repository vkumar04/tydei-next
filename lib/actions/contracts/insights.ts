"use server"

import { prisma } from "@/lib/db"
import { Prisma } from "@/lib/generated/prisma/client"
import { normalizeSku } from "@/lib/contracts/normalize-sku"
import { skuKeySql } from "@/lib/divisions/visible-pricing-items"
import { requireFacility } from "@/lib/actions/auth"
import { contractOwnershipWhere } from "@/lib/actions/contracts-auth"
import {
  calculateMarketShare,
  type MarketShareResult,
} from "@/lib/contracts/compliance"
import { loadContractPOCompliance } from "@/lib/contracts/po-compliance"
import {
  analyzePriceDiscrepancies,
  type ContractPriceLookup,
  type InvoiceLineForVariance,
} from "@/lib/contracts/price-variance"
import { serialize } from "@/lib/serialize"
import { VOID_STATUS } from "@/lib/invoices/status"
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
      productCategory: { select: { name: true } },
      contractCategories: {
        include: { productCategory: { select: { name: true } } },
      },
      contractFacilities: { select: { facilityId: true } },
    },
  })
  const spendFacilityIds = contractAccrualFacilityIds(contract, facility.id)
  const spendFacilityWhere = cogFacilityWhere(spendFacilityIds)
  const marketShareWhere = {
    ...spendFacilityWhere,
    transactionDate: { lte: new Date() },
  }

  const vendorIds = contractVendorIds(contract)

  const compliance = await loadContractPOCompliance(contract, spendFacilityIds)

  const pricedKeys = Array.from(
    new Set(
      contract.pricingItems
        .map((p) => normalizeSku(p.vendorItemNo))
        .filter((k) => k.length > 0),
    ),
  )
  const matchedLineIds =
    pricedKeys.length === 0 || vendorIds.length === 0
      ? []
      : await prisma.$queryRaw<{ id: string }[]>`
          SELECT il.id
          FROM invoice_line_item il
          JOIN invoice i ON i.id = il."invoiceId"
          WHERE i."facilityId" IN (${Prisma.join(spendFacilityIds)})
            AND i."vendorId" IN (${Prisma.join(vendorIds)})
            AND i.status <> ${VOID_STATUS}
            AND il."vendorItemNo" IS NOT NULL
            AND ${skuKeySql(Prisma.sql`il."vendorItemNo"`)} = ANY(${pricedKeys}::text[])
        `
  const invoiceLines =
    matchedLineIds.length === 0
      ? []
      : await prisma.invoiceLineItem.findMany({
          where: {
            id: { in: matchedLineIds.map((r) => r.id) },
            invoice: { ...spendFacilityWhere, vendorId: { in: vendorIds }, status: { not: VOID_STATUS } },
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
    const key = normalizeSku(item.vendorItemNo)
    if (key) priceLookup.set(`${contract.id}::${key}`, Number(item.unitPrice))
  }
  const varianceLines: InvoiceLineForVariance[] = invoiceLines
    .filter((l): l is typeof l & { vendorItemNo: string } => l.vendorItemNo != null)
    .map((l) => ({
      id: l.id,
      contractId: contract.id,
      vendorItemNo: normalizeSku(l.vendorItemNo),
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
          ...marketShareWhere,
          vendorId: contract.vendorId,
          category: { in: categoryNames },
        },
        _sum: { extendedPrice: true },
      }),
      prisma.cOGRecord.aggregate({
        where: {
          ...marketShareWhere,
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
        where: { ...marketShareWhere, vendorId: contract.vendorId },
        _sum: { extendedPrice: true },
      }),
      prisma.cOGRecord.aggregate({
        where: marketShareWhere,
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
