"use server"

import { prisma } from "@/lib/db"
import { requireVendorDivisionScope } from "@/lib/divisions/caller-divisions"
import { contractsPrimaryOwnedByVendor } from "@/lib/actions/contracts-vendor-auth"
import { serialize } from "@/lib/serialize"
import { loadContractRenewalRisk } from "@/lib/contracts/renewal-risk"
import { withTelemetry } from "@/lib/actions/analytics/_telemetry"
import { mapInBatchesSettled } from "@/lib/utils/map-in-batches"
import {
  VENDOR_RENEWAL_RISK_BATCH_MAX,
  vendorRenewalRiskBatchInputSchema,
} from "@/lib/validators/renewal-risk"

const RENEWAL_RISK_CONCURRENCY = 4

export interface VendorRenewalRiskRow {
  contractId: string
  riskScore: number
  riskLevel: "low" | "medium" | "high"
}

export async function getVendorRenewalRiskBatch(
  contractIds: string[],
): Promise<Record<string, VendorRenewalRiskRow>> {
  const parsed = vendorRenewalRiskBatchInputSchema.safeParse(contractIds)
  if (!parsed.success) {
    throw new Error(
      `Renewal-risk batch rejected — expected at most ${VENDOR_RENEWAL_RISK_BATCH_MAX} contract ids.`,
    )
  }
  const ids = Array.from(new Set(parsed.data))
  return withTelemetry(
    "getVendorRenewalRiskBatch",
    { count: ids.length },
    () => _getVendorRenewalRiskBatchImpl(ids),
  )
}

async function _getVendorRenewalRiskBatchImpl(
  contractIds: string[],
): Promise<Record<string, VendorRenewalRiskRow>> {
  if (contractIds.length === 0) return {}
  const { vendor, divisionIds } = await requireVendorDivisionScope()

  const contracts = await prisma.contract.findMany({
    where: {
      AND: [{ id: { in: contractIds } }, contractsPrimaryOwnedByVendor(vendor.id, divisionIds)],
    },
    include: {
      contractFacilities: { select: { facilityId: true } },
      productCategory: { select: { name: true } },
      terms: {
        include: { tiers: { orderBy: { tierNumber: "asc" } } },
        orderBy: { createdAt: "asc" },
      },
    },
  })

  const ownedIds = new Set(contracts.map((c) => c.id))
  const unowned = contractIds.filter((id) => !ownedIds.has(id))
  if (unowned.length > 0) {
    throw new Error(
      `Renewal-risk batch rejected — ${unowned.length} contract id(s) not accessible.`,
    )
  }

  const asOf = new Date()
  const results = await mapInBatchesSettled(contracts, RENEWAL_RISK_CONCURRENCY, (c) =>
    loadContractRenewalRisk(c, {
      callerFacilityId: null,
      asOf,
      vendorScope: { vendorId: vendor.id, divisionIds },
    }),
  )
  const out: Record<string, VendorRenewalRiskRow> = {}
  for (const r of results) {
    if (!r.ok) {
      console.error("[getVendorRenewalRiskBatch]", r.error, {
        vendorId: vendor.id,
        contractId: r.item.id,
      })
      continue
    }
    out[r.item.id] = {
      contractId: r.item.id,
      riskScore: r.value.riskScore,
      riskLevel: r.value.riskLevel,
    }
  }

  return serialize(out)
}
