import { prisma } from "@/lib/db"
import { contractsOwnedByFacility } from "@/lib/actions/contracts-auth"
import { loadContractsMatchedSpend } from "@/lib/contracts/contract-matched-spend"
import { endOfDayUTC } from "@/lib/contracts/recompute/accrual-windows"

export interface AiSpendAnalysisContract {
  contractId: string
  contractName: string
  vendor: string
  category: string
  spend: number
}

export interface FacilityAiSpendAnalysis {
  basis: string
  startDate: string
  endDate: string
  totalSpend: number
  byVendor: Record<string, number>
  byCategory: Record<string, number>
  contracts: AiSpendAnalysisContract[]
}

const BASIS =
  "Matched contract spend: purchases matched to each of your facility's contracts (on contract or price variance) with a transaction date in the range, across every facility that participates in the contract. Off-contract and unmatched purchases are not included."

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/

function parseDay(value: string): Date | null {
  if (!ISO_DAY.test(value)) return null
  const d = new Date(`${value}T00:00:00.000Z`)
  return Number.isNaN(d.getTime()) ? null : d
}

export async function loadFacilityAiSpendAnalysis(
  facilityId: string,
  startDate: string,
  endDate: string,
): Promise<FacilityAiSpendAnalysis | { error: string }> {
  const from = parseDay(startDate)
  const toDay = parseDay(endDate)
  if (!from || !toDay) return { error: "Dates must be YYYY-MM-DD" }
  if (from > toDay) return { error: "startDate must be on or before endDate" }

  const contracts = await prisma.contract.findMany({
    where: contractsOwnedByFacility(facilityId),
    select: {
      id: true,
      name: true,
      facilityId: true,
      contractFacilities: { select: { facilityId: true } },
      vendor: { select: { name: true } },
      productCategory: { select: { name: true } },
    },
  })
  const spendById = await loadContractsMatchedSpend(contracts, {
    from,
    to: endOfDayUTC(toDay),
  })

  const byVendor: Record<string, number> = {}
  const byCategory: Record<string, number> = {}
  const rows: AiSpendAnalysisContract[] = []
  let totalSpend = 0
  for (const c of contracts) {
    const spend = spendById.get(c.id) ?? 0
    if (spend === 0) continue
    const vendor = c.vendor.name
    const category = c.productCategory?.name ?? "Uncategorized"
    totalSpend += spend
    byVendor[vendor] = (byVendor[vendor] ?? 0) + spend
    byCategory[category] = (byCategory[category] ?? 0) + spend
    rows.push({ contractId: c.id, contractName: c.name, vendor, category, spend })
  }
  rows.sort((a, b) => b.spend - a.spend)

  return {
    basis: BASIS,
    startDate,
    endDate,
    totalSpend,
    byVendor,
    byCategory,
    contracts: rows,
  }
}
