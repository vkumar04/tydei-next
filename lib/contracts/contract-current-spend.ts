import { prisma } from "@/lib/db"
import {
  contractAccrualFacilityIds,
  type ContractFacilityLinks,
} from "@/lib/contracts/contract-facility-scope"
import {
  loadContractsAccrualSpend,
  type AccrualSpendContract,
} from "@/lib/contracts/contract-accrual-spend"
import {
  loadContractsMatchedSpend,
  type MatchedSpendContract,
} from "@/lib/contracts/contract-matched-spend"
import { getTrailing12MonthWindow } from "@/lib/dates/trailing-window"

export interface CurrentSpendContract extends ContractFacilityLinks, AccrualSpendContract {
  id: string
}

export type CurrentSpendSource = "periods" | "contract" | "vendor" | "none"

export interface ContractCurrentSpend {
  currentSpend: number
  source: CurrentSpendSource
}

export interface CurrentSpendPeriod {
  periodStart: Date
  periodEnd: Date
}

function accrualScoped(
  contracts: readonly CurrentSpendContract[],
  callerFacilityId: string,
): MatchedSpendContract[] {
  return contracts.map((c) => {
    const ids = contractAccrualFacilityIds(c, callerFacilityId)
    return {
      id: c.id,
      facilityId: ids[0] ?? null,
      contractFacilities: ids.map((facilityId) => ({ facilityId })),
    }
  })
}

export function pickCurrentSpend(
  periodSpend: number,
  matchedSpend: number,
  vendorSpend = 0,
): ContractCurrentSpend {
  if (periodSpend > 0) return { currentSpend: periodSpend, source: "periods" }
  if (matchedSpend > 0) return { currentSpend: matchedSpend, source: "contract" }
  if (vendorSpend > 0) return { currentSpend: vendorSpend, source: "vendor" }
  return { currentSpend: 0, source: "none" }
}

export async function loadContractsCurrentSpend(
  contracts: readonly CurrentSpendContract[],
  callerFacilityId: string,
  options: { asOf?: Date; period?: CurrentSpendPeriod | null } = {},
): Promise<Map<string, ContractCurrentSpend>> {
  const out = new Map<string, ContractCurrentSpend>()
  if (contracts.length === 0) return out
  const { start, end } = getTrailing12MonthWindow(options.asOf ?? new Date())
  const period = options.period ?? null
  const [periodRows, matched] = await Promise.all([
    prisma.contractPeriod.groupBy({
      by: ["contractId"],
      where: {
        contractId: { in: contracts.map((c) => c.id) },
        ...(period
          ? {
              periodStart: { gte: period.periodStart },
              periodEnd: { lte: period.periodEnd },
            }
          : { periodEnd: { gte: start, lte: end } }),
      },
      _sum: { totalSpend: true },
    }),
    loadContractsMatchedSpend(accrualScoped(contracts, callerFacilityId), {
      from: start,
      to: end,
    }),
  ])
  const periodSpend = new Map<string, number>()
  for (const row of periodRows) {
    periodSpend.set(row.contractId, Number(row._sum?.totalSpend ?? 0))
  }
  const needVendor = contracts.filter(
    (c) => (periodSpend.get(c.id) ?? 0) <= 0 && (matched.get(c.id) ?? 0) <= 0,
  )
  const window = period ? { from: period.periodStart, to: period.periodEnd } : { from: start, to: end }
  const vendorSpend = await loadContractsAccrualSpend(needVendor, callerFacilityId, window)
  for (const c of contracts) {
    out.set(
      c.id,
      pickCurrentSpend(
        periodSpend.get(c.id) ?? 0,
        matched.get(c.id) ?? 0,
        vendorSpend.get(c.id) ?? 0,
      ),
    )
  }
  return out
}
