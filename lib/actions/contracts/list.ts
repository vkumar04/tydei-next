"use server"

import { prisma } from "@/lib/db"
import { requireFacility } from "@/lib/actions/auth"
import {
  contractFiltersSchema,
  type ContractFilters,
} from "@/lib/validators/contracts"
import { Prisma } from "@/lib/generated/prisma/client"
import { serialize } from "@/lib/serialize"
import {
  facilityScopeClause,
  type FacilityScope,
} from "@/lib/actions/contracts-auth"
import { getCallerFacilityIds } from "@/lib/actions/facility-assignment"
import { sumOutstandingRebates } from "@/lib/contracts/rebate-outstanding"
import { sumCollectedRebates } from "@/lib/contracts/rebate-collected-filter"
import { sumEarnedRebatesLifetime } from "@/lib/contracts/rebate-earned-filter"
import { buildUnionCategoryWhereClause } from "@/lib/contracts/cog-category-filter"
import { facilityCogCategoryUniverse } from "@/lib/contracts/cog-category-universe"
import {
  applyConfirmedCategoryMapToNames,
  loadConfirmedCategoryMap,
} from "@/lib/categories/resolve"
import { contractVendorIds } from "@/lib/contracts/contract-vendor-ids"
import { getTrailing12MonthWindow } from "@/lib/dates/trailing-window"
import { effectiveStatusWhere } from "@/lib/contracts/lifecycle-status"
import {
  cogFacilityWhere,
  contractAccrualFacilityIds,
} from "@/lib/contracts/contract-facility-scope"
import { insensitiveContains } from "@/lib/db/insensitive-equals"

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
            payPeriodEnd: true,
            collectionDate: true,
          },
        },
        terms: {
          select: { appliesTo: true, categories: true },
        },
        contractFacilities: { select: { facilityId: true } },
      },
      orderBy: { updatedAt: "desc" },
      skip: ((filters.page ?? 1) - 1) * (filters.pageSize ?? 20),
      take: filters.pageSize ?? 20,
    }),
    prisma.contract.count({ where }),
  ])

  const today = new Date()

  const { start: windowStart, end: windowEnd } = getTrailing12MonthWindow(today)
  const contractIds = contracts.map((c) => c.id)

  const spendGroups = new Map<string, { facilityIds: string[]; contracts: typeof contracts }>()
  for (const c of contracts) {
    const facilityIds = contractAccrualFacilityIds(c, facility.id)
    const key = facilityIds.join(",")
    const group = spendGroups.get(key) ?? { facilityIds, contracts: [] }
    group.contracts.push(c)
    spendGroups.set(key, group)
  }
  const universeFacilityIds = Array.from(
    new Set([...spendGroups.values()].flatMap((g) => g.facilityIds)),
  )
  const universeByFacility = new Map(
    await Promise.all(
      universeFacilityIds.map(
        async (id) => [id, await facilityCogCategoryUniverse(id)] as const,
      ),
    ),
  )

  const periodSpendAgg =
    contractIds.length === 0
      ? []
      : await prisma.contractPeriod.groupBy({
          by: ["contractId"],
          where: {
            contractId: { in: contractIds },
            periodEnd: { gte: windowStart, lte: windowEnd },
          },
          _sum: { totalSpend: true },
        })
  const periodSpendByContract = new Map<string, number>()
  for (const row of periodSpendAgg) {
    periodSpendByContract.set(
      row.contractId,
      Number(row._sum?.totalSpend ?? 0),
    )
  }

  const cogSpendByContract = new Map<string, number>()
  const vendorWindowSpendByContract = new Map<string, number>()
  const perContractCategorySpend = new Map<string, number>()

  await Promise.all(
    [...spendGroups.values()].map(async (group) => {
      const facilityWhere = cogFacilityWhere(group.facilityIds)
      const groupContractIds = group.contracts.map((c) => c.id)
      const groupVendorIds = Array.from(
        new Set(group.contracts.flatMap((c) => contractVendorIds(c))),
      )
      const groupUniverse = Array.from(
        new Set(group.facilityIds.flatMap((id) => universeByFacility.get(id) ?? [])),
      )
      const categoryScopedContracts: Array<{
        id: string
        vendorIds: string[]
        categories: Set<string>
      }> = []
      for (const c of group.contracts) {
        const vids = contractVendorIds(c)
        if (vids.length === 0) continue
        const termScopes = (c.terms ?? []).map((t) => ({
          appliesTo: t.appliesTo,
          categories: t.categories,
        }))
        const unionWhere = buildUnionCategoryWhereClause(termScopes, groupUniverse)
        const cats = unionWhere.category?.in
        if (!cats || cats.length === 0) continue
        categoryScopedContracts.push({ id: c.id, vendorIds: vids, categories: new Set(cats) })
      }
      const scopedVendorIds = Array.from(
        new Set(categoryScopedContracts.flatMap((c) => c.vendorIds)),
      )
      const scopedCategories = Array.from(
        new Set(categoryScopedContracts.flatMap((c) => [...c.categories])),
      )

      const [cogByContractAgg, cogByVendorAgg, cogByVendorCategory] = await Promise.all([
        prisma.cOGRecord.groupBy({
          by: ["contractId"],
          where: {
            ...facilityWhere,
            contractId: { in: groupContractIds },
            transactionDate: { gte: windowStart, lte: windowEnd },
          },
          _sum: { extendedPrice: true },
        }),
        groupVendorIds.length === 0
          ? Promise.resolve(
              [] as Array<{
                vendorId: string | null
                _sum: { extendedPrice: Prisma.Decimal | null }
              }>,
            )
          : prisma.cOGRecord.groupBy({
              by: ["vendorId"],
              where: {
                ...facilityWhere,
                vendorId: { in: groupVendorIds },
                transactionDate: { gte: windowStart, lte: windowEnd },
              },
              _sum: { extendedPrice: true },
            }),
        categoryScopedContracts.length === 0
          ? Promise.resolve(
              [] as Array<{
                vendorId: string | null
                category: string | null
                _sum: { extendedPrice: Prisma.Decimal | null }
              }>,
            )
          : prisma.cOGRecord.groupBy({
              by: ["vendorId", "category"],
              where: {
                ...facilityWhere,
                vendorId: { in: scopedVendorIds },
                category: { in: scopedCategories },
                transactionDate: { gte: windowStart, lte: windowEnd },
              },
              _sum: { extendedPrice: true },
            }),
      ])

      for (const row of cogByContractAgg) {
        if (row.contractId) {
          cogSpendByContract.set(row.contractId, Number(row._sum?.extendedPrice ?? 0))
        }
      }
      const vendorSpend = new Map<string, number>()
      for (const row of cogByVendorAgg) {
        if (row.vendorId) vendorSpend.set(row.vendorId, Number(row._sum?.extendedPrice ?? 0))
      }
      for (const c of group.contracts) {
        vendorWindowSpendByContract.set(
          c.id,
          contractVendorIds(c).reduce((sum, vid) => sum + (vendorSpend.get(vid) ?? 0), 0),
        )
      }
      const bucket = new Map<string, number>()
      for (const row of cogByVendorCategory) {
        if (!row.vendorId || row.category == null) continue
        bucket.set(`${row.vendorId}::${row.category}`, Number(row._sum?.extendedPrice ?? 0))
      }
      for (const c of categoryScopedContracts) {
        let sum = 0
        for (const vid of c.vendorIds) {
          for (const cat of c.categories) sum += bucket.get(`${vid}::${cat}`) ?? 0
        }
        perContractCategorySpend.set(c.id, sum)
      }
    }),
  )

  const withDerived = contracts.map((c) => {
    const rebateEarned = sumEarnedRebatesLifetime(c.rebates ?? [], today)
    const rebateCollected = sumCollectedRebates(c.rebates ?? [])
    const rebateOutstanding = sumOutstandingRebates(c.rebates ?? [], today)

    const periodSpend = periodSpendByContract.get(c.id) ?? 0
    const cogContractSpend = cogSpendByContract.get(c.id) ?? 0
    const cogVendorSpend = c.vendorId
      ? (perContractCategorySpend.get(c.id) ?? vendorWindowSpendByContract.get(c.id) ?? 0)
      : 0
    const currentSpend =
      periodSpend > 0
        ? periodSpend
        : cogContractSpend > 0
          ? cogContractSpend
          : cogVendorSpend

    const { rebates: _r, terms: _t, contractFacilities: _cf, ...scalar } = c
    void _r
    void _t
    void _cf
    return { ...scalar, rebateEarned, rebateCollected, rebateOutstanding, currentSpend }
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

