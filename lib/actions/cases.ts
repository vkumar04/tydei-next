"use server"

import { roundToCents } from "@/lib/money/round"
import { prisma } from "@/lib/db"
import type { Prisma } from "@/lib/generated/prisma/client"
import { requireFacility } from "@/lib/actions/auth"
import { requireCanMutate } from "@/lib/actions/auth-permissions"
import type { CaseInput, CaseSupplyInput } from "@/lib/validators/cases"
import { serialize } from "@/lib/serialize"
import { logAudit } from "@/lib/audit"
import {
  pricedCaseFields,
  resolveCaseReimbursement,
  scheduleContractName,
} from "@/lib/case-costing/cpt-rate-map"
import type { ReimbursementBasis } from "@/lib/case-costing/reimbursement-basis"
import {
  loadPayorRateSchedule,
  payorRateEligibleWhere,
} from "@/lib/case-costing/payor-rate-schedule"
import { payorContractTermContains } from "@/lib/case-costing/payor-contract-term"
import {
  avgMarginPerPricedCase,
  pricedCaseMargin,
} from "@/lib/case-costing/priced-margin"
import { recomputeCaseSupplyContractStatus } from "@/lib/case-costing/recompute-supply"
import { staleCaseDateWarning } from "@/lib/case-costing/stale-case-date-warning"
import { normalizeImportedPayorClass } from "@/lib/case-costing/payor-mix"
import { insensitiveContains } from "@/lib/db/insensitive-equals"
import {
  caseSupplyCompliance,
  computeCaseCompliance,
  summarizeFacilityCompliance,
  type CaseSupplyCompliance,
} from "@/lib/case-costing/compliance"

export interface CaseWithRelations {
  id: string
  caseNumber: string
  surgeonName: string | null
  dateOfSurgery: string
  primaryCptCode: string | null
  totalSpend: number
  totalReimbursement: number
  reimbursementBasis: ReimbursementBasis
  reimbursementContractName: string | null
  margin: number
  complianceStatus: string
  supplyCompliance: CaseSupplyCompliance
  procedureCount: number
  supplyCount: number
}

export interface CasePayorContractOption {
  id: string
  payorName: string
  contractNumber: string
  effectiveDate: string
  expirationDate: string
}

export interface CaseDetail {
  id: string
  caseNumber: string
  surgeonName: string | null
  dateOfSurgery: string
  primaryCptCode: string | null
  timeInOr: string | null
  timeOutOr: string | null
  payorClass: string | null
  totalSpend: number
  totalReimbursement: number
  reimbursementBasis: ReimbursementBasis
  reimbursementContractName: string | null
  margin: number
  complianceStatus: string
  payorLink: {
    payorContractId: string | null
    source: string | null
    contract: CasePayorContractOption | null
    honored: boolean
    inTerm: boolean
  }
  payorContractOptions: CasePayorContractOption[]
  procedures: { id: string; cptCode: string; description: string | null }[]
  supplies: {
    id: string
    materialName: string
    vendorItemNo: string | null
    usedCost: number
    quantity: number
    extendedCost: number
    isOnContract: boolean
  }[]
}

export interface CPTCodeAnalysis {
  cptCode: string
  description: string | null
  caseCount: number
  avgCost: number
  minCost: number
  maxCost: number
  surgeonBreakdown: { surgeonName: string; avgCost: number; count: number }[]
}

export interface CaseCostingReport {
  totalCases: number
  totalSpend: number
  avgCostPerCase: number
  totalReimbursement: number
  pricedCaseCount: number
  avgMarginPerPricedCase: number | null
  complianceRate: number
  monthlyCosts: { month: string; spend: number; reimbursement: number }[]
  topSurgeons: { name: string; cases: number; spend: number }[]
}

export async function getCases(input: {
  facilityId?: string
  surgeonName?: string
  dateFrom?: string
  dateTo?: string
  cptCode?: string
  page?: number
  pageSize?: number
}): Promise<{ cases: CaseWithRelations[]; total: number }> {
  const { facility } = await requireFacility()

  const page = input.page ?? 1
  const pageSize = input.pageSize ?? 20

  const where = {
    facilityId: facility.id,
    ...(input.surgeonName && { surgeonName: insensitiveContains(input.surgeonName) }),
    ...(input.cptCode && { primaryCptCode: input.cptCode }),
    ...(input.dateFrom || input.dateTo
      ? {
          dateOfSurgery: {
            ...(input.dateFrom && { gte: new Date(input.dateFrom) }),
            ...(input.dateTo && { lte: new Date(input.dateTo) }),
          },
        }
      : {}),
  }

  const [records, total, cptRateSchedule] = await Promise.all([
    prisma.case.findMany({
      where,
      include: {
        procedures: { select: { id: true, cptCode: true } },
        supplies: {
          select: {
            id: true,
            vendorItemNo: true,
            isOnContract: true,
            extendedCost: true,
          },
        },
      },
      orderBy: { dateOfSurgery: "desc" },
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    prisma.case.count({ where }),
    loadPayorRateSchedule(facility.id),
  ])

  return serialize({
    cases: records.map((c) => {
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
      const effectiveReimbursement = reimbursement.amount
      const effectiveMargin = effectiveReimbursement - Number(c.totalSpend)

      return {
        id: c.id,
        caseNumber: c.caseNumber,
        surgeonName: c.surgeonName,
        dateOfSurgery: c.dateOfSurgery.toISOString().slice(0, 10),
        primaryCptCode: c.primaryCptCode,
        totalSpend: Number(c.totalSpend),
        totalReimbursement: effectiveReimbursement,
        reimbursementBasis: reimbursement.basis,
        reimbursementContractName: scheduleContractName(
          cptRateSchedule,
          reimbursement.payorContractId,
        ),
        margin: effectiveMargin,
        complianceStatus: c.complianceStatus,
        supplyCompliance: caseSupplyCompliance(
          c.supplies.map((s) => ({
            vendorItemNo: s.vendorItemNo,
            isOnContract: s.isOnContract,
            extendedCost: Number(s.extendedCost),
          })),
        ),
        procedureCount: c.procedures.length,
        supplyCount: c.supplies.length,
      }
    }),
    total,
  })
}

function payorContractOption(c: {
  id: string
  payorName: string
  contractNumber: string
  effectiveDate: Date
  expirationDate: Date
}): CasePayorContractOption {
  return {
    id: c.id,
    payorName: c.payorName,
    contractNumber: c.contractNumber,
    effectiveDate: c.effectiveDate.toISOString().slice(0, 10),
    expirationDate: c.expirationDate.toISOString().slice(0, 10),
  }
}

const casePayorContractOptionSelect = {
  id: true,
  payorName: true,
  contractNumber: true,
  effectiveDate: true,
  expirationDate: true,
} satisfies Prisma.PayorContractSelect

export async function getCase(id: string): Promise<CaseDetail | null> {
  const { facility } = await requireFacility()

  const c = await prisma.case.findFirst({
    where: { id, facilityId: facility.id },
    include: {
      procedures: true,
      supplies: true,
    },
  })
  if (!c) return null

  const [cptRateSchedule, eligibleContracts, linkedContract] = await Promise.all([
    loadPayorRateSchedule(facility.id),
    prisma.payorContract.findMany({
      where: payorRateEligibleWhere(facility.id),
      select: casePayorContractOptionSelect,
      orderBy: [{ payorName: "asc" }, { effectiveDate: "desc" }],
      take: 500,
    }),
    c.payorContractId
      ? prisma.payorContract.findFirst({
          where: { id: c.payorContractId, facilityId: facility.id },
          select: casePayorContractOptionSelect,
        })
      : Promise.resolve(null),
  ])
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
  const priced = pricedCaseFields(reimbursement)
  const linkHonored = Boolean(
    linkedContract && eligibleContracts.some((e) => e.id === linkedContract.id),
  )

  return serialize({
    id: c.id,
    caseNumber: c.caseNumber,
    surgeonName: c.surgeonName,
    dateOfSurgery: c.dateOfSurgery.toISOString().slice(0, 10),
    primaryCptCode: c.primaryCptCode,
    timeInOr: c.timeInOr,
    timeOutOr: c.timeOutOr,
    payorClass: c.payorClass,
    totalSpend: Number(c.totalSpend),
    ...priced,
    reimbursementContractName: scheduleContractName(
      cptRateSchedule,
      reimbursement.payorContractId,
    ),
    margin: priced.totalReimbursement - Number(c.totalSpend),
    complianceStatus: c.complianceStatus,
    payorLink: {
      payorContractId: c.payorContractId,
      source: c.payorContractId ? c.payorLinkSource : null,
      contract: linkedContract ? payorContractOption(linkedContract) : null,
      honored: linkHonored,
      inTerm: linkedContract
        ? payorContractTermContains(linkedContract, c.dateOfSurgery)
        : false,
    },
    payorContractOptions: eligibleContracts
      .filter((e) => payorContractTermContains(e, c.dateOfSurgery))
      .map(payorContractOption),
    procedures: c.procedures.map((p) => ({
      id: p.id,
      cptCode: p.cptCode,
      description: p.procedureDescription,
    })),
    supplies: c.supplies.map((s) => ({
      id: s.id,
      materialName: s.materialName,
      vendorItemNo: s.vendorItemNo,
      usedCost: Number(s.usedCost),
      quantity: s.quantity,
      extendedCost: Number(s.extendedCost),
      isOnContract: s.isOnContract,
    })),
  })
}

function parseDateToUTC(raw: string): Date {
  const trimmed = raw.trim()

  const slashMatch = trimmed.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/)
  if (slashMatch) {
    const [, m, d, y] = slashMatch
    return new Date(Date.UTC(Number(y), Number(m) - 1, Number(d)))
  }

  const isoMatch = trimmed.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/)
  if (isoMatch) {
    const [, y, m, d] = isoMatch
    return new Date(Date.UTC(Number(y), Number(m) - 1, Number(d)))
  }

  const parsed = new Date(trimmed)
  if (!isNaN(parsed.getTime())) return parsed

  return new Date()
}

export async function importCases(input: {
  facilityId?: string
  cases: CaseInput[]
}): Promise<{
  imported: number
  errors: number
  caseIds: Record<string, string>
  dateWarning: string | null
}> {
  const { facility, user } = await requireFacility()
  await requireCanMutate()

  let imported = 0
  let errors = 0
  const BATCH = 500

  const dateWarning = staleCaseDateWarning(
    input.cases.map((c) => parseDateToUTC(c.dateOfSurgery)),
    new Date(),
  )

  for (let i = 0; i < input.cases.length; i += BATCH) {
    const batch = input.cases.slice(i, i + BATCH)
    try {
      const result = await prisma.case.createMany({
        skipDuplicates: true,
        data: batch.map((caseData) => {
          const spend = caseData.totalSpend

          const reimburse = caseData.totalReimbursement ?? 0

          const dateOfSurgery = parseDateToUTC(caseData.dateOfSurgery)

          return {
            caseNumber: caseData.caseNumber,
            facilityId: facility.id,
            surgeonName: caseData.surgeonName,
            surgeonId: caseData.surgeonId,
            dateOfSurgery,
            primaryCptCode: caseData.primaryCptCode,
            totalSpend: spend,
            totalReimbursement: reimburse,
            margin: reimburse - spend,
            timeInOr: caseData.timeInOr,
            timeOutOr: caseData.timeOutOr,
            payorClass: normalizeImportedPayorClass(caseData.payorClass),
          }
        }),
      })
      imported += result.count
    } catch {
      errors += batch.length
    }
  }

  const caseIds: Record<string, string> = {}
  const caseNumbers = input.cases.map((c) => c.caseNumber)
  for (let i = 0; i < caseNumbers.length; i += BATCH) {
    const rows = await prisma.case.findMany({
      where: {
        facilityId: facility.id,
        caseNumber: { in: caseNumbers.slice(i, i + BATCH) },
      },
      select: { id: true, caseNumber: true },
    })
    for (const r of rows) caseIds[r.caseNumber] = r.id
  }

  await logAudit({
    userId: user.id,
    action: "cases.imported",
    entityType: "case",
    metadata: { imported, errors, totalCases: input.cases.length },
  })

  return { imported, errors, caseIds, dateWarning }
}

export async function recomputeSupplyContractStatus(): Promise<{
  scanned: number
  flippedOn: number
  flippedOff: number
}> {
  const { facility } = await requireFacility()
  await requireCanMutate()
  return recomputeCaseSupplyContractStatus(prisma, facility.id)
}

export async function deleteAllCases(): Promise<{ deleted: number }> {
  const { facility, user } = await requireFacility()
  await requireCanMutate()

  const result = await prisma.case.deleteMany({
    where: { facilityId: facility.id },
  })

  await logAudit({
    userId: user.id,
    action: "cases.deleted_all",
    entityType: "case",
    metadata: { deleted: result.count },
  })

  return { deleted: result.count }
}

export async function importCaseSupplies(input: {
  caseId: string
  supplies: CaseSupplyInput[]
}): Promise<{ imported: number; matched: number }> {
  const { facility } = await requireFacility()
  await requireCanMutate()

  await prisma.case.findUniqueOrThrow({
    where: { id: input.caseId, facilityId: facility.id },
    select: { id: true },
  })

  let imported = 0
  let matched = 0

  const existingSupplies = await prisma.caseSupply.findMany({
    where: { caseId: input.caseId },
    select: { vendorItemNo: true, extendedCost: true },
  })
  const existingKeys = new Set(
    existingSupplies.map(
      (s) => `${s.vendorItemNo ?? ""}|${Number(s.extendedCost)}`,
    ),
  )

  const data: Prisma.CaseSupplyCreateManyInput[] = []
  for (const supply of input.supplies) {
    const extCost = roundToCents(
      supply.extendedCost ?? supply.usedCost * (supply.quantity ?? 1),
    )
    if (existingKeys.has(`${supply.vendorItemNo ?? ""}|${extCost}`)) {
      continue
    }
    data.push({
      caseId: input.caseId,
      materialName: supply.materialName,
      vendorItemNo: supply.vendorItemNo,
      usedCost: roundToCents(supply.usedCost),
      quantity: supply.quantity ?? 1,
      extendedCost: extCost,
      isOnContract: supply.isOnContract ?? false,
      contractId: supply.contractId,
    })
    imported++
    if (supply.isOnContract) matched++
  }

  const CHUNK = 1000
  for (let i = 0; i < data.length; i += CHUNK) {
    await prisma.caseSupply.createMany({ data: data.slice(i, i + CHUNK) })
  }

  return { imported, matched }
}

export interface CaseProcedureInput {
  cptCode: string
  description?: string
}

export async function importCaseProcedures(input: {
  caseId: string
  procedures: CaseProcedureInput[]
}): Promise<{ imported: number; skipped: number }> {
  const { facility } = await requireFacility()
  await requireCanMutate()

  await prisma.case.findUniqueOrThrow({
    where: { id: input.caseId, facilityId: facility.id },
    select: { id: true },
  })

  const existing = await prisma.caseProcedure.findMany({
    where: { caseId: input.caseId },
    select: { cptCode: true },
  })
  const seen = new Set(existing.map((p) => p.cptCode))

  let imported = 0
  let skipped = 0
  const data: Array<{
    caseId: string
    cptCode: string
    procedureDescription: string | null
  }> = []

  for (const proc of input.procedures) {
    if (!proc.cptCode || seen.has(proc.cptCode)) {
      skipped++
      continue
    }
    seen.add(proc.cptCode)
    data.push({
      caseId: input.caseId,
      cptCode: proc.cptCode,
      procedureDescription: proc.description || null,
    })
    imported++
  }

  if (data.length > 0) {
    await prisma.caseProcedure.createMany({ data })
  }

  return { imported, skipped }
}

export async function getCPTAnalysis(
  _facilityId?: string
): Promise<CPTCodeAnalysis[]> {
  const { facility } = await requireFacility()

  const cases = await prisma.case.findMany({
    where: { facilityId: facility.id, primaryCptCode: { not: null } },
    select: {
      primaryCptCode: true,
      surgeonName: true,
      totalSpend: true,
    },
  })

  const cptMap = new Map<
    string,
    { costs: number[]; surgeons: Map<string, { total: number; count: number }> }
  >()

  for (const c of cases) {
    const code = c.primaryCptCode!
    if (!cptMap.has(code)) {
      cptMap.set(code, { costs: [], surgeons: new Map() })
    }
    const entry = cptMap.get(code)!
    const cost = Number(c.totalSpend)
    entry.costs.push(cost)

    if (c.surgeonName) {
      const surgeon = entry.surgeons.get(c.surgeonName) ?? { total: 0, count: 0 }
      surgeon.total += cost
      surgeon.count++
      entry.surgeons.set(c.surgeonName, surgeon)
    }
  }

  return serialize(Array.from(cptMap.entries())
    .map(([code, data]) => ({
      cptCode: code,
      description: null,
      caseCount: data.costs.length,
      avgCost: data.costs.reduce((a, b) => a + b, 0) / data.costs.length,
      minCost: Math.min(...data.costs),
      maxCost: Math.max(...data.costs),
      surgeonBreakdown: Array.from(data.surgeons.entries()).map(
        ([surgeonName, s]) => ({
          surgeonName,
          avgCost: s.total / s.count,
          count: s.count,
        })
      ),
    }))
    .sort((a, b) => b.caseCount - a.caseCount))
}


export async function getCaseCostingReportData(input: {
  facilityId?: string
  surgeonName?: string
  contractId?: string
  dateFrom?: string
  dateTo?: string
}): Promise<CaseCostingReport> {
  const { facility } = await requireFacility()

  const where = {
    facilityId: facility.id,
    ...(input.surgeonName && { surgeonName: input.surgeonName }),
    ...(input.dateFrom || input.dateTo
      ? {
          dateOfSurgery: {
            ...(input.dateFrom && { gte: new Date(input.dateFrom) }),
            ...(input.dateTo && { lte: new Date(input.dateTo) }),
          },
        }
      : {}),
  }

  const [cases, cptRateSchedule] = await Promise.all([
    prisma.case.findMany({
      where,
      include: {
        procedures: { select: { cptCode: true } },
        supplies: {
          select: { vendorItemNo: true, isOnContract: true, extendedCost: true },
        },
      },
      orderBy: { dateOfSurgery: "asc" },
    }),
    loadPayorRateSchedule(facility.id),
  ])
  const reimbursementFor = (c: (typeof cases)[number]) =>
    resolveCaseReimbursement(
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

  const totalCases = cases.length
  const totalSpend = cases.reduce((s, c) => s + Number(c.totalSpend), 0)
  const priced = pricedCaseMargin(
    cases.map((c) => {
      const reimbursement = reimbursementFor(c)
      return {
        totalSpend: Number(c.totalSpend),
        totalReimbursement: reimbursement.amount,
        reimbursementBasis: reimbursement.basis,
      }
    }),
  )
  const totalReimbursement = priced.pricedReimbursement
  const compliance = summarizeFacilityCompliance(
    computeCaseCompliance(
      cases.map((c) => ({
        caseId: c.id,
        supplies: c.supplies.map((sup) => ({
          vendorItemNo: sup.vendorItemNo,
          isOnContract: sup.isOnContract,
          extendedCost: Number(sup.extendedCost),
        })),
      })),
    ),
  )

  const monthlyMap = new Map<string, { spend: number; reimbursement: number }>()
  for (const c of cases) {
    const month = c.dateOfSurgery.toISOString().slice(0, 7)
    const entry = monthlyMap.get(month) ?? { spend: 0, reimbursement: 0 }
    entry.spend += Number(c.totalSpend)
    entry.reimbursement += reimbursementFor(c).amount
    monthlyMap.set(month, entry)
  }

  const surgeonMap = new Map<string, { cases: number; spend: number }>()
  for (const c of cases) {
    if (!c.surgeonName) continue
    const entry = surgeonMap.get(c.surgeonName) ?? { cases: 0, spend: 0 }
    entry.cases++
    entry.spend += Number(c.totalSpend)
    surgeonMap.set(c.surgeonName, entry)
  }

  return serialize({
    totalCases,
    totalSpend,
    avgCostPerCase: totalCases > 0 ? totalSpend / totalCases : 0,
    totalReimbursement,
    pricedCaseCount: priced.pricedCaseCount,
    avgMarginPerPricedCase: avgMarginPerPricedCase(priced),
    complianceRate: compliance.compliancePercent,
    monthlyCosts: Array.from(monthlyMap.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([month, data]) => ({ month, ...data })),
    topSurgeons: Array.from(surgeonMap.entries())
      .sort(([, a], [, b]) => b.spend - a.spend)
      .slice(0, 10)
      .map(([name, data]) => ({ name, ...data })),
  })
}
