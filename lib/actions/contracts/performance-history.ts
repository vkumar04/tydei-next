"use server"
import { primaryContractOwnershipWhereVendor } from "@/lib/actions/contracts-vendor-auth"
import { requireVendorDivisionScope } from "@/lib/divisions/caller-divisions"
import { prisma } from "@/lib/db"
import { requireFacility } from "@/lib/actions/auth"
import { contractOwnershipWhere } from "@/lib/actions/contracts-auth"
import { serialize } from "@/lib/serialize"
import {
  cogFacilityWhere,
  contractAccrualFacilityIds,
  contractParticipatingFacilityIds,
} from "@/lib/contracts/contract-facility-scope"
import {
  aggregateRebatesByQuarter,
  type RebateRowForQuarterly,
} from "@/lib/contracts/rebate-quarterly"

export interface MonthlyPoint { month: string; spend: number }
export interface QuarterlyPoint { quarter: string; rebateEarned: number; rebateCollected: number }

export async function getContractPerformanceHistory(contractId: string): Promise<{
  monthly: MonthlyPoint[]
  quarterly: QuarterlyPoint[]
}> {
  const { facility } = await requireFacility()
  const contract = await prisma.contract.findUniqueOrThrow({
    where: contractOwnershipWhere(contractId, facility.id),
    select: {
      id: true,
      vendorId: true,
      effectiveDate: true,
      facilityId: true,
      contractFacilities: { select: { facilityId: true } },
    },
  })
  return _buildPerformanceHistory(
    contract,
    contractAccrualFacilityIds(contract, facility.id),
  )
}

export async function getVendorContractPerformanceHistory(
  contractId: string,
): Promise<{ monthly: MonthlyPoint[]; quarterly: QuarterlyPoint[] }> {
  const { vendor, divisionIds } = await requireVendorDivisionScope()
  const contract = await prisma.contract.findFirstOrThrow({
    where: primaryContractOwnershipWhereVendor(contractId, vendor.id, divisionIds),
    select: {
      id: true,
      vendorId: true,
      effectiveDate: true,
      facilityId: true,
      contractFacilities: { select: { facilityId: true } },
    },
  })
  const facilityIds = contractParticipatingFacilityIds(contract)
  if (facilityIds.length === 0) return serialize({ monthly: [], quarterly: [] })
  return _buildPerformanceHistory(contract, facilityIds)
}

async function _buildPerformanceHistory(
  contract: {
    id: string
    vendorId: string | null
    effectiveDate: Date
  },
  facilityIds: readonly string[],
): Promise<{ monthly: MonthlyPoint[]; quarterly: QuarterlyPoint[] }> {
  const since = new Date(contract.effectiveDate)
  const cog = await prisma.cOGRecord.findMany({
    where: {
      ...cogFacilityWhere(facilityIds),
      OR: [
        { contractId: contract.id },
        { contractId: null, vendorId: contract.vendorId },
      ],
      transactionDate: { gte: since, lte: new Date() },
    },
    select: { transactionDate: true, extendedPrice: true },
  })
  const monthMap = new Map<string, number>()
  for (const r of cog) {
    if (!r.transactionDate) continue
    const key = r.transactionDate.toISOString().slice(0, 7)
    monthMap.set(key, (monthMap.get(key) ?? 0) + Number(r.extendedPrice ?? 0))
  }
  const monthly = Array.from(monthMap.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([month, spend]) => ({ month, spend }))

  const rebates = await prisma.rebate.findMany({
    where: { contractId: contract.id },
    select: {
      payPeriodEnd: true,
      rebateEarned: true,
      rebateCollected: true,
      collectionDate: true,
    },
  })
  const quarterly = aggregateRebatesByQuarter(
    rebates as RebateRowForQuarterly[],
    new Date(),
  )

  return serialize({ monthly, quarterly })
}
