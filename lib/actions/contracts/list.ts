"use server"

import { prisma } from "@/lib/db"
import { requireFacility } from "@/lib/actions/auth"
import {
  contractFiltersSchema,
  type ContractFilters,
} from "@/lib/validators/contracts"
import { serialize } from "@/lib/serialize"
import {
  facilityScopeClause,
  type FacilityScope,
} from "@/lib/actions/contracts-auth"
import { getCallerFacilityIds } from "@/lib/actions/facility-assignment"
import { sumOutstandingRebates } from "@/lib/contracts/rebate-outstanding"
import { sumCollectedRebates } from "@/lib/contracts/rebate-collected-filter"
import { sumEarnedRebatesLifetime } from "@/lib/contracts/rebate-earned-filter"
import {
  applyConfirmedCategoryMapToNames,
  loadConfirmedCategoryMap,
} from "@/lib/categories/resolve"
import { effectiveStatusWhere } from "@/lib/contracts/lifecycle-status"
import { insensitiveContains } from "@/lib/db/insensitive-equals"
import type { Prisma } from "@/lib/generated/prisma/client"
import { loadContractsCurrentSpend } from "@/lib/contracts/contract-current-spend"
import { loadContractsTrailingEarnedRate } from "@/lib/contracts/contract-earned-rate"

export async function getContracts(input: ContractFilters) {
  const { facility } = await requireFacility()
  const filters = contractFiltersSchema.parse(input)

  const scope: FacilityScope = filters.facilityScope ?? "this"
  const accessibleFacilityIds =
    scope === "all" ? await getCallerFacilityIds() : undefined
  const facilityClause = facilityScopeClause(
    scope,
    facility.id,
    accessibleFacilityIds,
  )

  const conditions: Prisma.ContractWhereInput[] = [facilityClause]

  if (filters.status) {
    conditions.push(effectiveStatusWhere(filters.status, new Date()))
  }
  if (filters.type) conditions.push({ contractType: filters.type })
  if (filters.search) {
    conditions.push({
      OR: [
        { name: insensitiveContains(filters.search) },
        { vendor: { name: insensitiveContains(filters.search) } },
        { contractNumber: insensitiveContains(filters.search) },
      ],
    })
  }

  const where: Prisma.ContractWhereInput = { AND: conditions }

  const [contracts, total] = await Promise.all([
    prisma.contract.findMany({
      where,
      include: {
        vendor: { select: { id: true, name: true, logoUrl: true } },
        productCategory: { select: { id: true, name: true } },
        facility: { select: { id: true, name: true } },
        rebates: {
          select: {
            rebateEarned: true,
            rebateCollected: true,
            payPeriodStart: true,
            payPeriodEnd: true,
            collectionDate: true,
          },
        },
        contractFacilities: { select: { facilityId: true } },
        terms: { select: { appliesTo: true, categories: true, termType: true } },
      },
      orderBy: { updatedAt: "desc" },
      skip: ((filters.page ?? 1) - 1) * (filters.pageSize ?? 20),
      take: filters.pageSize ?? 20,
    }),
    prisma.contract.count({ where }),
  ])

  const today = new Date()

  const [spendByContract, earnedRateByContract] = await Promise.all([
    loadContractsCurrentSpend(contracts, facility.id, { asOf: today }),
    loadContractsTrailingEarnedRate(contracts, facility.id, today),
  ])

  const withDerived = contracts.map((c) => {
    const rebateEarned = sumEarnedRebatesLifetime(c.rebates ?? [], today)
    const rebateCollected = sumCollectedRebates(c.rebates ?? [])
    const rebateOutstanding = sumOutstandingRebates(c.rebates ?? [], today)
    const currentSpend = spendByContract.get(c.id)?.currentSpend ?? 0
    const earnedRate = earnedRateByContract.get(c.id) ?? null

    const { rebates: _r, contractFacilities: _cf, terms: _t, ...scalar } = c
    void _r
    void _cf
    void _t
    return {
      ...scalar,
      rebateEarned,
      rebateCollected,
      rebateOutstanding,
      currentSpend,
      earnedRatePct12mo: earnedRate?.ratePct ?? null,
    }
  })

  const listCategoryMap = await loadConfirmedCategoryMap(facility.id).catch(() => {
    return new Map<string, string>()
  })
  const mappedList =
    listCategoryMap.size === 0
      ? withDerived
      : withDerived.map((c) =>
          c.productCategory
            ? {
                ...c,
                productCategory: {
                  ...c.productCategory,
                  name: applyConfirmedCategoryMapToNames(
                    [c.productCategory.name],
                    listCategoryMap,
                  )[0],
                },
              }
            : c,
        )

  return serialize({ contracts: mappedList, total })
}

