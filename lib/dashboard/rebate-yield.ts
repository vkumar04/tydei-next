import { prisma } from "@/lib/db"
import { contractsOwnedByFacility } from "@/lib/actions/contracts-auth"
import { loadContractsEarnedRateInWindow } from "@/lib/contracts/contract-earned-rate"
import {
  combineEarnedRateBases,
  type EarnedPeriodRow,
} from "@/lib/contracts/contract-matched-spend"
import { isRebateEarnedInWindow } from "@/lib/contracts/rebate-earned-filter"
import { getPeriodRangeStart } from "@/lib/dates/period-range"
import type { FacilityRebateYield } from "@/lib/dashboard/rebate-yield-display"

export interface FacilityYieldRebateRow extends EarnedPeriodRow {
  contractId: string
}

export function groupRebatesEarnedInWindow(
  rows: readonly FacilityYieldRebateRow[],
  windowStart: Date | null,
  asOf: Date,
): Map<string, EarnedPeriodRow[]> {
  const out = new Map<string, EarnedPeriodRow[]>()
  for (const r of rows) {
    if (!isRebateEarnedInWindow(r, windowStart, asOf)) continue
    const list = out.get(r.contractId) ?? []
    list.push(r)
    out.set(r.contractId, list)
  }
  return out
}

export async function loadFacilityRebateYield(
  facilityId: string,
  rows: readonly FacilityYieldRebateRow[],
  referenceDate: Date,
): Promise<FacilityRebateYield> {
  const ytdStart = getPeriodRangeStart("ytd", referenceDate)
  const byContract = groupRebatesEarnedInWindow(rows, ytdStart, referenceDate)
  if (byContract.size === 0) return combineEarnedRateBases([])
  const contracts = await prisma.contract.findMany({
    where: {
      AND: [contractsOwnedByFacility(facilityId), { id: { in: [...byContract.keys()] } }],
    },
    select: {
      id: true,
      facilityId: true,
      vendorId: true,
      additionalVendorIds: true,
      contractFacilities: { select: { facilityId: true } },
      terms: { select: { appliesTo: true, categories: true, termType: true } },
    },
  })
  const bases = await loadContractsEarnedRateInWindow(
    contracts.map((c) => ({ ...c, rebates: byContract.get(c.id) ?? [] })),
    facilityId,
    ytdStart,
    referenceDate,
  )
  return combineEarnedRateBases(bases.values())
}
