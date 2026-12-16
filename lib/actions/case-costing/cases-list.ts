"use server"

import { prisma } from "@/lib/db"
import { requireFacility } from "@/lib/actions/auth"
import { serialize } from "@/lib/serialize"
import {
  resolveCaseReimbursement,
  scheduleContractName,
} from "@/lib/case-costing/cpt-rate-map"
import { loadPayorRateSchedule } from "@/lib/case-costing/payor-rate-schedule"
import type { Prisma } from "@/lib/generated/prisma/client"

export interface GetCasesForFacilityFilters {
  dateFrom?: string | Date | null
  dateTo?: string | Date | null
  surgeons?: string[]
  cptCodes?: string[]
  limit?: number
}

export async function getCasesForFacility(
  filters: GetCasesForFacilityFilters = {},
) {
  const { facility } = await requireFacility()

  const limit = filters.limit ?? CASE_LIST_LIMIT

  const [cases, cptRateSchedule] = await Promise.all([
    prisma.case.findMany({
      where: caseListWhere(facility.id, filters),
      take: limit,
      orderBy: [{ dateOfSurgery: "desc" }, { id: "desc" }],
      include: {
        supplies: {
          select: {
            id: true,
            vendorItemNo: true,
            materialName: true,
            usedCost: true,
            quantity: true,
            extendedCost: true,
            contractId: true,
          },
        },
        procedures: {
          select: {
            id: true,
            cptCode: true,
          },
        },
      },
    }),
    loadPayorRateSchedule(facility.id),
  ])
  const withReimbursement = cases.map((c) => {
    const reimbursement = resolveCaseReimbursement(
      {
        storedReimbursement: Number(c.totalReimbursement),
        payorClass: c.payorClass,
        payorContractId: c.payorContractId,
        primaryCptCode: c.primaryCptCode,
        procedureCptCodes: c.procedures.map((p) => p.cptCode),
      },
      cptRateSchedule,
      c.dateOfSurgery,
    )
    return {
      ...c,
      totalReimbursement: reimbursement.amount,
      reimbursementBasis: reimbursement.basis,
      reimbursementContractName: scheduleContractName(
        cptRateSchedule,
        reimbursement.payorContractId,
      ),
      margin: reimbursement.amount - Number(c.totalSpend),
    }
  })

  return serialize(withReimbursement)
}

const CASE_LIST_LIMIT = 500

function caseListWhere(
  facilityId: string,
  filters: GetCasesForFacilityFilters,
): Prisma.CaseWhereInput {
  const dateFrom = toDate(filters.dateFrom)
  const dateTo = toDate(filters.dateTo)
  return {
    facilityId,
    ...(dateFrom && { dateOfSurgery: { gte: dateFrom } }),
    ...(dateTo && !dateFrom && { dateOfSurgery: { lte: dateTo } }),
    ...(dateFrom && dateTo && { dateOfSurgery: { gte: dateFrom, lte: dateTo } }),
    ...(filters.surgeons &&
      filters.surgeons.length > 0 && {
        surgeonName: { in: filters.surgeons },
      }),
    ...(filters.cptCodes &&
      filters.cptCodes.length > 0 && {
        primaryCptCode: { in: filters.cptCodes },
      }),
  }
}

export async function countCasesForFacility(
  filters: GetCasesForFacilityFilters = {},
): Promise<number> {
  const { facility } = await requireFacility()
  return prisma.case.count({ where: caseListWhere(facility.id, filters) })
}

function toDate(v: string | Date | null | undefined): Date | null {
  if (!v) return null
  if (v instanceof Date) return v
  const d = new Date(v)
  return Number.isNaN(d.getTime()) ? null : d
}

export async function getSurgeonsForFacility(): Promise<string[]> {
  const { facility } = await requireFacility()

  const rows = await prisma.case.groupBy({
    by: ["surgeonName"],
    where: {
      facilityId: facility.id,
      surgeonName: { not: null },
    },
  })

  return rows
    .map((r) => r.surgeonName)
    .filter((n): n is string => n !== null)
    .sort((a, b) => a.localeCompare(b))
}

export async function getCptCodesForFacility(): Promise<string[]> {
  const { facility } = await requireFacility()

  const rows = await prisma.case.groupBy({
    by: ["primaryCptCode"],
    where: {
      facilityId: facility.id,
      primaryCptCode: { not: null },
    },
  })

  return rows
    .map((r) => r.primaryCptCode)
    .filter((c): c is string => c !== null)
    .sort((a, b) => a.localeCompare(b))
}
