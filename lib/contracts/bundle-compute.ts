import type { Prisma, PrismaClient } from "@/lib/generated/prisma/client"
import { ACCRUAL_SPEND_MATCH_STATUSES, contractTaggedSpendWhere } from "@/lib/contracts/accrual-spend-filter"
import {
  cogFacilityWhere,
  contractAccrualFacilityIds,
} from "@/lib/contracts/contract-facility-scope"
import { contractsOwnedByFacility } from "@/lib/actions/contracts-auth"
import { contractsCoveringVendorsWhere, contractVendorIds } from "@/lib/contracts/contract-vendor-ids"
import { engineEligibleContractWhere } from "@/lib/contracts/lifecycle-status"
import { endOfDayUTC } from "@/lib/contracts/recompute/accrual-windows"
import {
  evaluateBundle,
  type BundleEvaluation,
  type BundleMemberInput,
} from "@/lib/contracts/bundle-evaluate"

type PrismaLike = PrismaClient | Prisma.TransactionClient

export interface BundleComputeResult extends BundleEvaluation {
  bundleId: string
  windowStart: Date | null
  windowEnd: Date | null
}

const facilityLinkSelect = {
  facilityId: true,
  contractFacilities: { select: { facilityId: true } },
} as const

function startOfDayUTC(d: Date): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()))
}

export interface VendorMemberContracts {
  contractIds: string[]
  uncontractedVendorIds: ReadonlySet<string>
}

const NO_VENDOR_MEMBERS: VendorMemberContracts = {
  contractIds: [],
  uncontractedVendorIds: new Set(),
}

export async function loadUncontractedVendorIds(
  db: PrismaLike,
  input: {
    facilityId: string
    vendorIds: readonly string[]
    windowStart: Date | null
    windowEnd: Date | null
  },
): Promise<Set<string>> {
  const vendorIds = [...new Set(input.vendorIds)]
  if (vendorIds.length === 0) return new Set()
  const contracts = await db.contract.findMany({
    where: {
      AND: [
        contractsOwnedByFacility(input.facilityId),
        contractsCoveringVendorsWhere(vendorIds),
        engineEligibleContractWhere(),
        ...(input.windowStart ? [{ expirationDate: { gte: startOfDayUTC(input.windowStart) } }] : []),
        ...(input.windowEnd ? [{ effectiveDate: { lte: endOfDayUTC(input.windowEnd) } }] : []),
      ],
    },
    select: { vendorId: true, additionalVendorIds: true },
  })
  const contracted = new Set(contracts.flatMap(contractVendorIds))
  return new Set(vendorIds.filter((id) => !contracted.has(id)))
}

async function loadVendorMemberContracts(
  db: PrismaLike,
  input: {
    facilityId: string
    vendorIds: readonly string[]
    windowStart: Date | null
    windowEnd: Date | null
  },
): Promise<VendorMemberContracts> {
  if (input.vendorIds.length === 0) return NO_VENDOR_MEMBERS
  const [owned, uncontractedVendorIds] = await Promise.all([
    db.contract.findMany({
      where: {
        AND: [
          contractsOwnedByFacility(input.facilityId),
          contractsCoveringVendorsWhere(input.vendorIds),
        ],
      },
      select: { id: true },
    }),
    loadUncontractedVendorIds(db, input),
  ])
  return { contractIds: owned.map((c) => c.id), uncontractedVendorIds }
}

export function bundleMemberSpendWhere(
  member: {
    contractId: string | null
    vendorId: string | null
    contract: Parameters<typeof contractAccrualFacilityIds>[0] | null
  },
  primaryContract: Parameters<typeof contractAccrualFacilityIds>[0],
  callerFacilityId: string,
  windowStart: Date | null,
  windowEnd: Date | null,
  asOf: Date,
  vendorMembers: VendorMemberContracts = NO_VENDOR_MEMBERS,
): Prisma.COGRecordWhereInput | null {
  const windowClose = windowEnd ? endOfDayUTC(windowEnd) : null
  const dateWhere: Prisma.COGRecordWhereInput = {
    transactionDate: {
      ...(windowStart ? { gte: windowStart } : {}),
      lte: windowClose && windowClose < asOf ? windowClose : asOf,
    },
  }
  if (member.contractId && member.contract) {
    return {
      ...contractTaggedSpendWhere(member.contractId),
      ...cogFacilityWhere(contractAccrualFacilityIds(member.contract, callerFacilityId)),
      ...dateWhere,
    }
  }
  if (member.vendorId && vendorMembers.uncontractedVendorIds.has(member.vendorId)) {
    return { vendorId: member.vendorId, facilityId: callerFacilityId, ...dateWhere }
  }
  if (member.vendorId) {
    return {
      vendorId: member.vendorId,
      contractId: { in: vendorMembers.contractIds },
      matchStatus: { in: [...ACCRUAL_SPEND_MATCH_STATUSES] },
      ...cogFacilityWhere(contractAccrualFacilityIds(primaryContract, callerFacilityId)),
      ...dateWhere,
    }
  }
  return null
}

export async function computeBundleStatus(
  db: PrismaLike,
  bundleId: string,
  facilityId: string,
  asOf: Date = new Date(),
): Promise<BundleComputeResult | null> {
  const bundle = await db.tieInBundle.findUnique({
    where: { id: bundleId },
    include: {
      primaryContract: { select: facilityLinkSelect },
      members: {
        orderBy: { createdAt: "asc" },
        include: {
          contract: {
            select: {
              id: true,
              name: true,
              vendor: { select: { name: true } },
              ...facilityLinkSelect,
            },
          },
        },
      },
    },
  })
  if (!bundle) return null

  const windowStart = bundle.effectiveStart ?? null
  const windowEnd = bundle.effectiveEnd ?? null

  const vendorOnlyIds = Array.from(
    new Set(
      bundle.members
        .filter((m) => !m.contractId && m.vendorId)
        .map((m) => m.vendorId as string),
    ),
  )
  const vendors =
    vendorOnlyIds.length > 0
      ? await db.vendor.findMany({
          where: { id: { in: vendorOnlyIds } },
          select: { id: true, name: true },
        })
      : []
  const vendorNameById = new Map(vendors.map((v) => [v.id, v.name]))
  const vendorMembers = await loadVendorMemberContracts(db, {
    facilityId,
    vendorIds: vendorOnlyIds,
    windowStart,
    windowEnd,
  })

  const inputs: BundleMemberInput[] = await Promise.all(
    bundle.members.map(async (m) => {
      const where = bundleMemberSpendWhere(
        m,
        bundle.primaryContract,
        facilityId,
        windowStart,
        windowEnd,
        asOf,
        vendorMembers,
      )
      const agg = where
        ? await db.cOGRecord.aggregate({ where, _sum: { extendedPrice: true } })
        : null
      return {
        memberId: m.id,
        contractId: m.contractId,
        vendorId: m.vendorId,
        contractName: m.contract?.name ?? null,
        vendorName:
          m.contract?.vendor.name ??
          (m.vendorId ? (vendorNameById.get(m.vendorId) ?? null) : null),
        minimumSpend: Number(m.minimumSpend ?? 0),
        weightPercent: Number(m.weightPercent),
        rebateContribution:
          m.rebateContribution != null ? Number(m.rebateContribution) : null,
        currentSpend: Number(agg?._sum.extendedPrice ?? 0),
        countsAllPurchases:
          !m.contractId && m.vendorId !== null && vendorMembers.uncontractedVendorIds.has(m.vendorId),
      }
    }),
  )

  const evaluation = evaluateBundle(
    bundle.complianceMode,
    {
      baseRate: Number(bundle.baseRate ?? 0),
      bonusRate: bundle.bonusRate != null ? Number(bundle.bonusRate) : null,
      acceleratorMultiplier:
        bundle.acceleratorMultiplier != null
          ? Number(bundle.acceleratorMultiplier)
          : bundle.bonusMultiplier != null
            ? Number(bundle.bonusMultiplier)
            : null,
      facilityBonusRate:
        bundle.facilityBonusRate != null ? Number(bundle.facilityBonusRate) : null,
    },
    inputs,
  )

  return { bundleId, windowStart, windowEnd, ...evaluation }
}
