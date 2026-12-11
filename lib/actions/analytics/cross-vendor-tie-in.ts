"use server"

import { prisma } from "@/lib/db"
import { requireFacility } from "@/lib/actions/auth"
import { requireVendorDivisionScope } from "@/lib/divisions/caller-divisions"
import { serialize } from "@/lib/serialize"
import type { CrossVendorResult } from "@/lib/contracts/tie-in-compliance"
import {
  bundleMemberSpendWhere,
  loadUncontractedVendorIds,
  computeCrossVendorTieInStatus,
} from "@/lib/contracts/bundle-compute"
import { contractsPrimaryOwnedByVendor } from "@/lib/actions/contracts-vendor-auth"
import { contractsOwnedByFacility } from "@/lib/actions/contracts-auth"
import { withTelemetry } from "@/lib/actions/analytics/_telemetry"
import {
  vendorTieInSelfPosition,
  type VendorTieInSelfPosition,
} from "@/lib/contracts/vendor-tie-in-position"

export interface CrossVendorTieInRow {
  id: string
  name: string
  status: string
  effectiveDate: string
  expirationDate: string
  facilityBonusRate: number
  facilityBonusRequirement: "all_compliant" | "none"
  result: CrossVendorResult
  members: Array<{
    vendorId: string
    vendorName: string
    minimumSpend: number
    rebateContribution: number
    currentSpend: number
    compliant: boolean
    metPct: number
    countsAllPurchases: boolean
  }>
}

export async function getCrossVendorTieIns(): Promise<CrossVendorTieInRow[]> {
  return withTelemetry("getCrossVendorTieIns", {}, () =>
    _getCrossVendorTieInsImpl(),
  )
}

async function _getCrossVendorTieInsImpl(): Promise<CrossVendorTieInRow[]> {
  const { facility } = await requireFacility()

  const tieIns = await prisma.crossVendorTieIn.findMany({
    where: { facilityId: facility.id, status: "active" },
    orderBy: { name: "asc" },
    include: {
      members: {
        orderBy: { createdAt: "asc" },
        include: { vendor: { select: { id: true, name: true } } },
      },
    },
  })
  if (tieIns.length === 0) return []

  const rows: CrossVendorTieInRow[] = await Promise.all(
    tieIns.map(async (t) => {
      const status = await computeCrossVendorTieInStatus(prisma, t)
      const result = status.crossVendor as CrossVendorResult
      return {
        id: t.id,
        name: t.name,
        status: t.status,
        effectiveDate: t.effectiveDate.toISOString(),
        expirationDate: t.expirationDate.toISOString(),
        facilityBonusRate: Number(t.facilityBonusRate),
        facilityBonusRequirement:
          t.facilityBonusRequirement === "all_compliant" ? "all_compliant" : "none",
        result,
        members: status.members.map((m) => ({
          vendorId: m.vendorId ?? m.memberId,
          vendorName: m.label,
          minimumSpend: m.minimumSpend,
          rebateContribution: m.rebateContribution ?? 0,
          currentSpend: m.currentSpend,
          compliant: m.compliant,
          metPct:
            m.minimumSpend > 0
              ? Math.min(100, (m.currentSpend / m.minimumSpend) * 100)
              : 100,
          countsAllPurchases: m.countsAllPurchases === true,
        })),
      }
    }),
  )

  return serialize(rows)
}

export interface VendorTieInMembershipRow {
  id: string
  name: string
  status: string
  effectiveDate: string
  expirationDate: string
  facilityName: string
  facilityBonusRate: number
  facilityBonusRequirement: "all_compliant" | "none"
  membersTotal: number
  countsAllPurchases: boolean
  self: VendorTieInSelfPosition
}

export async function getVendorCrossVendorTieInMemberships(): Promise<
  VendorTieInMembershipRow[]
> {
  return withTelemetry("getVendorCrossVendorTieInMemberships", {}, () =>
    _getVendorCrossVendorTieInMembershipsImpl(),
  )
}

async function _getVendorCrossVendorTieInMembershipsImpl(): Promise<
  VendorTieInMembershipRow[]
> {
  const { vendor, divisionIds } = await requireVendorDivisionScope()
  if (divisionIds !== undefined) return []

  const memberships = await prisma.crossVendorTieInMember.findMany({
    where: { vendorId: vendor.id, crossVendorTieIn: { status: "active" } },
    select: {
      minimumSpend: true,
      rebateContribution: true,
      crossVendorTieIn: {
        select: {
          id: true,
          name: true,
          status: true,
          effectiveDate: true,
          expirationDate: true,
          facilityId: true,
          facilityBonusRate: true,
          facilityBonusRequirement: true,
          facility: { select: { name: true } },
          _count: { select: { members: true } },
        },
      },
    },
  })
  if (memberships.length === 0) return []

  const spendByTieIn = new Map<string, number>()
  const countsAllByTieIn = new Set<string>()
  await Promise.all(
    memberships.map(async (m) => {
      const t = m.crossVendorTieIn
      const [ownContracts, uncontractedVendorIds] = await Promise.all([
        prisma.contract.findMany({
          where: {
            AND: [
              contractsPrimaryOwnedByVendor(vendor.id, divisionIds),
              contractsOwnedByFacility(t.facilityId),
            ],
          },
          select: { id: true },
        }),
        loadUncontractedVendorIds(prisma, {
          facilityId: t.facilityId,
          vendorIds: [vendor.id],
          windowStart: t.effectiveDate,
          windowEnd: t.expirationDate,
        }),
      ])
      const where = bundleMemberSpendWhere(
        { contractId: null, vendorId: vendor.id, contract: null },
        { facilityId: t.facilityId, contractFacilities: [] },
        t.facilityId,
        t.effectiveDate,
        t.expirationDate,
        { contractIds: ownContracts.map((c) => c.id), uncontractedVendorIds },
      )
      const agg = where
        ? await prisma.cOGRecord.aggregate({ where, _sum: { extendedPrice: true } })
        : null
      if (uncontractedVendorIds.has(vendor.id)) countsAllByTieIn.add(t.id)
      spendByTieIn.set(t.id, Number(agg?._sum.extendedPrice ?? 0))
    }),
  )

  const rows: VendorTieInMembershipRow[] = memberships
    .map((m) => {
      const t = m.crossVendorTieIn
      return {
        id: t.id,
        name: t.name,
        status: t.status,
        effectiveDate: t.effectiveDate.toISOString(),
        expirationDate: t.expirationDate.toISOString(),
        facilityName: t.facility.name,
        facilityBonusRate: Number(t.facilityBonusRate),
        facilityBonusRequirement: (t.facilityBonusRequirement === "all_compliant"
          ? "all_compliant"
          : "none") as "all_compliant" | "none",
        membersTotal: t._count.members,
        countsAllPurchases: countsAllByTieIn.has(t.id),
        self: vendorTieInSelfPosition({
          vendorId: vendor.id,
          vendorName: vendor.name,
          minimumSpend: Number(m.minimumSpend),
          rebateContribution: Number(m.rebateContribution),
          currentSpend: spendByTieIn.get(t.id) ?? 0,
        }),
      }
    })
    .sort((a, b) => a.name.localeCompare(b.name))

  return serialize(rows)
}
