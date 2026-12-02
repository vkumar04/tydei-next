"use server"

import { prisma } from "@/lib/db"
import { requireFacility } from "@/lib/actions/auth"
import { contractOwnershipWhere } from "@/lib/actions/contracts-auth"
import { contractVendorIds } from "@/lib/contracts/contract-vendor-ids"
import { serialize } from "@/lib/serialize"
import { getTrailing12MonthWindow } from "@/lib/dates/trailing-window"
import {
  cogFacilityWhere,
  contractAccrualFacilityIds,
} from "@/lib/contracts/contract-facility-scope"

export interface OffContractSpendItem {
  vendorItemNo: string
  totalSpend: number
}

export interface OffContractSpendResult {
  onContract: number
  notPriced: number
  preMatch: number
  offContract: number
  topOnContract: OffContractSpendItem[]
  topNotPriced: OffContractSpendItem[]
  topPreMatch: OffContractSpendItem[]
  topOffContract: OffContractSpendItem[]
  onContractLast12mo: number

  offContractItems: OffContractSpendItem[]
}

export async function getOffContractSpend(
  contractId: string,
): Promise<OffContractSpendResult> {
  const { facility } = await requireFacility()
  const contract = await prisma.contract.findUniqueOrThrow({
    where: contractOwnershipWhere(contractId, facility.id),
    select: {
      id: true,
      vendorId: true,
      additionalVendorIds: true,
      facilityId: true,
      contractFacilities: { select: { facilityId: true } },
    },
  })
  const facilityWhere = cogFacilityWhere(contractAccrualFacilityIds(contract, facility.id))

  const vendorIds = contractVendorIds(contract)

  const scopeOR = [
    { contractId: contract.id },
    { contractId: null, vendorId: { in: vendorIds } },
  ]

  const { start: windowStart, end: windowEnd } = getTrailing12MonthWindow()
  const trailing12moWindow = {
    transactionDate: { gte: windowStart, lte: windowEnd },
  }

  const [
    onAgg,
    on12moAgg,
    notPricedAgg,
    preMatchAgg,
    offAgg,
    onItems,
    notPricedItems,
    preMatchItems,
    offItems,
  ] = await Promise.all([
    prisma.cOGRecord.aggregate({
      where: {
        ...facilityWhere,
        OR: scopeOR,
        matchStatus: { in: ["on_contract", "price_variance"] },
      },
      _sum: { extendedPrice: true },
    }),
    prisma.cOGRecord.aggregate({
      where: {
        ...facilityWhere,
        ...trailing12moWindow,
        OR: scopeOR,
        matchStatus: { in: ["on_contract", "price_variance"] },
      },
      _sum: { extendedPrice: true },
    }),
    prisma.cOGRecord.aggregate({
      where: {
        ...facilityWhere,
        OR: scopeOR,
        matchStatus: "off_contract_item",
      },
      _sum: { extendedPrice: true },
    }),
    prisma.cOGRecord.aggregate({
      where: {
        ...facilityWhere,
        OR: scopeOR,
        matchStatus: "out_of_scope",
      },
      _sum: { extendedPrice: true },
    }),
    prisma.cOGRecord.aggregate({
      where: {
        ...facilityWhere,
        OR: scopeOR,
        matchStatus: "unknown_vendor",
      },
      _sum: { extendedPrice: true },
    }),
    prisma.cOGRecord.groupBy({
      by: ["vendorItemNo"],
      where: {
        ...facilityWhere,
        OR: scopeOR,
        matchStatus: { in: ["on_contract", "price_variance"] },
        vendorItemNo: { not: null },
      },
      _sum: { extendedPrice: true },
      orderBy: { _sum: { extendedPrice: "desc" } },
      take: 10,
    }),
    prisma.cOGRecord.groupBy({
      by: ["vendorItemNo"],
      where: {
        ...facilityWhere,
        OR: scopeOR,
        matchStatus: "off_contract_item",
        vendorItemNo: { not: null },
      },
      _sum: { extendedPrice: true },
      orderBy: { _sum: { extendedPrice: "desc" } },
      take: 10,
    }),
    prisma.cOGRecord.groupBy({
      by: ["vendorItemNo"],
      where: {
        ...facilityWhere,
        OR: scopeOR,
        matchStatus: "out_of_scope",
        vendorItemNo: { not: null },
      },
      _sum: { extendedPrice: true },
      orderBy: { _sum: { extendedPrice: "desc" } },
      take: 10,
    }),
    prisma.cOGRecord.groupBy({
      by: ["vendorItemNo"],
      where: {
        ...facilityWhere,
        OR: scopeOR,
        matchStatus: "unknown_vendor",
        vendorItemNo: { not: null },
      },
      _sum: { extendedPrice: true },
      orderBy: { _sum: { extendedPrice: "desc" } },
      take: 10,
    }),
  ])

  const toItems = (
    rows: Array<{
      vendorItemNo: string | null
      _sum: { extendedPrice: unknown } | null
    }>,
  ): OffContractSpendItem[] =>
    rows
      .filter(
        (r): r is typeof r & { vendorItemNo: string } =>
          r.vendorItemNo !== null,
      )
      .map((r) => ({
        vendorItemNo: r.vendorItemNo,
        totalSpend: Number(r._sum?.extendedPrice ?? 0),
      }))

  const topOnContract = toItems(onItems)
  const topNotPriced = toItems(notPricedItems)
  const topPreMatch = toItems(preMatchItems)
  const topOffContract = toItems(offItems)

  return serialize({
    onContract: Number(onAgg._sum?.extendedPrice ?? 0),
    onContractLast12mo: Number(on12moAgg._sum?.extendedPrice ?? 0),
    notPriced: Number(notPricedAgg._sum?.extendedPrice ?? 0),
    preMatch: Number(preMatchAgg._sum?.extendedPrice ?? 0),
    offContract: Number(offAgg._sum?.extendedPrice ?? 0),
    topOnContract,
    topNotPriced,
    topPreMatch,
    topOffContract,
    offContractItems: topOffContract,
  })
}
