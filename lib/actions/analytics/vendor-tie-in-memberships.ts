"use server"

import { prisma } from "@/lib/db"
import { requireVendorDivisionScope } from "@/lib/divisions/caller-divisions"
import { serialize } from "@/lib/serialize"
import { failAction, type ActionResult } from "@/lib/action-result"
import { bundleMemberSpendWhere } from "@/lib/contracts/bundle-compute"
import { contractsPrimaryOwnedByVendor } from "@/lib/actions/contracts-vendor-auth"
import { contractsOwnedByFacility } from "@/lib/actions/contracts-auth"
import { withTelemetry } from "@/lib/actions/analytics/_telemetry"
import {
  vendorTieInSelfPosition,
  type VendorTieInSelfPosition,
} from "@/lib/contracts/vendor-tie-in-position"

export interface VendorTieInBundleMembershipRow {
  id: string
  title: string
  facilityName: string
  effectiveStart: string | null
  effectiveEnd: string | null
  facilityBonusRate: number | null
  facilityBonusRequirement: "all_compliant" | "none"
  membersTotal: number
  self: VendorTieInSelfPosition
}

export async function getVendorTieInBundleMemberships(): Promise<
  ActionResult<VendorTieInBundleMembershipRow[]>
> {
  try {
    const rows = await withTelemetry("getVendorTieInBundleMemberships", {}, () =>
      loadVendorTieInBundleMemberships(),
    )
    return { ok: true, data: rows }
  } catch (err) {
    return failAction(
      "[getVendorTieInBundleMemberships]",
      err,
      "Could not load tie-in bundle memberships.",
    )
  }
}

async function loadVendorTieInBundleMemberships(): Promise<VendorTieInBundleMembershipRow[]> {
  const { vendor, divisionIds } = await requireVendorDivisionScope()
  if (divisionIds !== undefined) return []

  const memberships = await prisma.tieInBundleMember.findMany({
    where: { vendorId: vendor.id, bundle: { complianceMode: "cross_vendor" } },
    select: {
      minimumSpend: true,
      rebateContribution: true,
      bundle: {
        select: {
          id: true,
          effectiveStart: true,
          effectiveEnd: true,
          facilityBonusRate: true,
          _count: { select: { members: true } },
          primaryContract: {
            select: {
              facilityId: true,
              facility: { select: { name: true } },
            },
          },
        },
      },
    },
  })

  const rows = await Promise.all(
    memberships.map(async (m): Promise<VendorTieInBundleMembershipRow | null> => {
      const b = m.bundle
      const facilityId = b.primaryContract.facilityId
      const facilityName = b.primaryContract.facility?.name
      if (!facilityId || !facilityName) return null
      const ownContracts = await prisma.contract.findMany({
        where: {
          AND: [
            contractsPrimaryOwnedByVendor(vendor.id, divisionIds),
            contractsOwnedByFacility(facilityId),
          ],
        },
        select: { id: true },
      })
      const where = bundleMemberSpendWhere(
        { contractId: null, vendorId: vendor.id, contract: null },
        { facilityId, contractFacilities: [] },
        facilityId,
        b.effectiveStart,
        b.effectiveEnd,
        ownContracts.map((c) => c.id),
      )
      const agg = where
        ? await prisma.cOGRecord.aggregate({ where, _sum: { extendedPrice: true } })
        : null
      const facilityBonusRate =
        b.facilityBonusRate != null ? Number(b.facilityBonusRate) : null
      return {
        id: b.id,
        title: `Cross-vendor bundle at ${facilityName}`,
        facilityName,
        effectiveStart: b.effectiveStart?.toISOString() ?? null,
        effectiveEnd: b.effectiveEnd?.toISOString() ?? null,
        facilityBonusRate,
        facilityBonusRequirement: facilityBonusRate != null ? "all_compliant" : "none",
        membersTotal: b._count.members,
        self: vendorTieInSelfPosition({
          vendorId: vendor.id,
          vendorName: vendor.name,
          minimumSpend: Number(m.minimumSpend ?? 0),
          rebateContribution: Number(m.rebateContribution ?? 0),
          currentSpend: Number(agg?._sum.extendedPrice ?? 0),
        }),
      }
    }),
  )

  return serialize(
    rows
      .filter((r): r is VendorTieInBundleMembershipRow => r !== null)
      .sort(
        (a, b) =>
          a.facilityName.localeCompare(b.facilityName) ||
          (a.effectiveStart ?? "").localeCompare(b.effectiveStart ?? "") ||
          a.id.localeCompare(b.id),
      ),
  )
}
