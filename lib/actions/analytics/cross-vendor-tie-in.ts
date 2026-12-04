"use server"

import { prisma } from "@/lib/db"
import { requireFacility } from "@/lib/actions/auth"
import { requireVendorDivisionScope } from "@/lib/divisions/caller-divisions"
import { serialize } from "@/lib/serialize"
import {
  crossVendorTieIn,
  type CrossVendorResult,
} from "@/lib/contracts/tie-in-bundle-math"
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
    metPct: number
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
      members: { include: { vendor: { select: { id: true, name: true } } } },
    },
  })
  if (tieIns.length === 0) return []

  const today = new Date()
  const startOfYear = new Date(today.getFullYear(), 0, 1)
  const allVendorIds = Array.from(
    new Set(tieIns.flatMap((t) => t.members.map((m) => m.vendorId))),
  )
  const cog = await prisma.cOGRecord.groupBy({
    by: ["vendorId"],
    where: {
      facilityId: facility.id,
      vendorId: { in: allVendorIds },
      transactionDate: { gte: startOfYear, lte: today },
    },
    _sum: { extendedPrice: true },
  })
  const spendByVendor = new Map<string, number>()
  for (const r of cog) {
    if (r.vendorId) {
      spendByVendor.set(r.vendorId, Number(r._sum.extendedPrice ?? 0))
    }
  }

  const rows: CrossVendorTieInRow[] = tieIns.map((t) => {
    const members = t.members.map((m) => ({
      vendorId: m.vendorId,
      vendorName: m.vendor.name,
      minimumSpend: Number(m.minimumSpend),
      rebateContribution: Number(m.rebateContribution),
      currentSpend: spendByVendor.get(m.vendorId) ?? 0,
    }))

    const result = crossVendorTieIn(members, {
      rate: Number(t.facilityBonusRate),
      requirement:
        t.facilityBonusRequirement === "all_compliant"
          ? "all_compliant"
          : "none",
    })

    return {
      id: t.id,
      name: t.name,
      status: t.status,
      effectiveDate: t.effectiveDate.toISOString(),
      expirationDate: t.expirationDate.toISOString(),
      facilityBonusRate: Number(t.facilityBonusRate),
      facilityBonusRequirement:
        t.facilityBonusRequirement === "all_compliant"
          ? "all_compliant"
          : "none",
      result,
      members: members.map((m) => ({
        ...m,
        metPct:
          m.minimumSpend > 0
            ? Math.min(100, (m.currentSpend / m.minimumSpend) * 100)
            : 100,
      })),
    }
  })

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

  const today = new Date()
  const startOfYear = new Date(today.getFullYear(), 0, 1)
  const facilityIds = Array.from(new Set(memberships.map((m) => m.crossVendorTieIn.facilityId)))
  const cog = await prisma.cOGRecord.groupBy({
    by: ["facilityId"],
    where: {
      facilityId: { in: facilityIds },
      vendorId: vendor.id,
      transactionDate: { gte: startOfYear, lte: today },
    },
    _sum: { extendedPrice: true },
  })
  const spendByFacility = new Map<string, number>()
  for (const r of cog) {
    if (!r.facilityId) continue
    spendByFacility.set(r.facilityId, Number(r._sum.extendedPrice ?? 0))
  }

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
        self: vendorTieInSelfPosition({
          vendorId: vendor.id,
          vendorName: vendor.name,
          minimumSpend: Number(m.minimumSpend),
          rebateContribution: Number(m.rebateContribution),
          currentSpend: spendByFacility.get(t.facilityId) ?? 0,
        }),
      }
    })
    .sort((a, b) => a.name.localeCompare(b.name))

  return serialize(rows)
}
