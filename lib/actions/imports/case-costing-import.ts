"use server"

import { revalidatePath } from "next/cache"
import { prisma } from "@/lib/db"
import { requireFacility } from "@/lib/actions/auth"
import { requireCanMutate } from "@/lib/actions/auth-permissions"
import { logAudit } from "@/lib/audit"
import {
  parseCSV,
  parseMoney,
  parseDate,
  mapColumnsWithAI,
  get,
} from "./shared"
import type { Prisma } from "@/lib/generated/prisma/client"

const LOOKUP_CHUNK = 1000
const INSERT_CHUNK = 1000
const UPDATE_CHUNK = 200

function errorMessage(err: unknown): string {
  return (err instanceof Error ? err.message : String(err)).slice(0, 160)
}

async function findCaseIdsByNumber(
  facilityId: string,
  caseNumbers: Iterable<string>,
): Promise<Map<string, string>> {
  const unique = [...new Set(caseNumbers)]
  const ids = new Map<string, string>()
  for (let i = 0; i < unique.length; i += LOOKUP_CHUNK) {
    const rows = await prisma.case.findMany({
      where: { facilityId, caseNumber: { in: unique.slice(i, i + LOOKUP_CHUNK) } },
      select: { id: true, caseNumber: true },
    })
    for (const r of rows) ids.set(r.caseNumber, r.id)
  }
  return ids
}

async function insertInChunks<T>(
  rows: T[],
  createMany: (chunk: T[]) => Promise<unknown>,
  createOne: (row: T) => Promise<unknown>,
): Promise<Map<T, string>> {
  const failures = new Map<T, string>()
  for (let i = 0; i < rows.length; i += INSERT_CHUNK) {
    const chunk = rows.slice(i, i + INSERT_CHUNK)
    try {
      await createMany(chunk)
    } catch {
      for (const row of chunk) {
        try {
          await createOne(row)
        } catch (err) {
          failures.set(row, errorMessage(err))
        }
      }
    }
  }
  return failures
}

async function createCaseStubs(
  facilityId: string,
  stubs: Map<string, Date>,
): Promise<{ ids: Map<string, string>; created: number; failures: Map<string, string> }> {
  const data = [...stubs].map(([caseNumber, dateOfSurgery]) => ({
    caseNumber,
    facilityId,
    dateOfSurgery,
  }))
  let created = 0
  const errors = new Map<string, string>()
  for (let i = 0; i < data.length; i += INSERT_CHUNK) {
    const chunk = data.slice(i, i + INSERT_CHUNK)
    try {
      created += (await prisma.case.createMany({ data: chunk, skipDuplicates: true })).count
    } catch {
      for (const row of chunk) {
        try {
          await prisma.case.create({ data: row, select: { id: true } })
          created++
        } catch (err) {
          errors.set(row.caseNumber, errorMessage(err))
        }
      }
    }
  }
  const ids = await findCaseIdsByNumber(facilityId, stubs.keys())
  const failures = new Map<string, string>()
  for (const caseNumber of stubs.keys()) {
    if (!ids.has(caseNumber)) {
      failures.set(caseNumber, errors.get(caseNumber) ?? "case could not be created")
    }
  }
  return { ids, created, failures }
}

type CaseFields = {
  surgeonName: string | null
  patientDob: Date | null
  dateOfSurgery: Date
  timeInOr: string | null
  timeOutOr: string | null
}

export async function ingestCaseDataCSV(
  csvText: string,
  fileName?: string,
): Promise<{
  created: number
  updated: number
  failed: number
  errors: string[]
}> {
  const session = await requireFacility()
  await requireCanMutate()
  const facilityId = session.facility.id
  const userId = session.user.id

  const rows = parseCSV(csvText)
  if (rows.length === 0)
    return { created: 0, updated: 0, failed: 0, errors: ["empty file"] }

  const headers = Object.keys(rows[0])
  const mapping = await mapColumnsWithAI(
    headers,
    [
      { key: "caseNumber", label: "Case ID / Case Number", required: true },
      { key: "surgeryDate", label: "Date of Surgery", required: true },
      {
        key: "surgeonName",
        label:
          "Surgeon — accept any column whose header contains 'surgeon' or 'physician' or 'doctor' or 'provider'",
        required: false,
      },
      { key: "patientDob", label: "Patient Date of Birth", required: false },
      {
        key: "timeIn",
        label: "Time wheeled into OR / Incision Time",
        required: false,
      },
      {
        key: "timeOut",
        label: "Time wheeled out of OR / Closure Time",
        required: false,
      },
    ],
    rows,
  )

  let created = 0
  let updated = 0
  let failed = 0
  const errors: string[] = []
  const parsed: Array<{ caseNumber: string; fields: CaseFields }> = []

  for (const row of rows) {
    const caseNumber = get(row, mapping, "caseNumber")
    if (!caseNumber) {
      failed++
      continue
    }

    const surgeryDate = parseDate(get(row, mapping, "surgeryDate"))
    if (!surgeryDate) {
      failed++
      errors.push(`${caseNumber}: invalid surgery date`)
      continue
    }

    const patientDob = parseDate(get(row, mapping, "patientDob"))
    let surgeonName: string | null = get(row, mapping, "surgeonName") || null
    if (!surgeonName) {
      for (const [key, val] of Object.entries(row)) {
        const lowerKey = key.toLowerCase()
        if (
          (lowerKey.includes("surgeon") ||
            lowerKey.includes("physician") ||
            lowerKey.includes("doctor") ||
            lowerKey.includes("provider")) &&
          val &&
          val.trim().length > 0
        ) {
          surgeonName = val.trim()
          break
        }
      }
    }
    parsed.push({
      caseNumber,
      fields: {
        surgeonName,
        patientDob,
        dateOfSurgery: surgeryDate,
        timeInOr: get(row, mapping, "timeIn") || null,
        timeOutOr: get(row, mapping, "timeOut") || null,
      },
    })
  }

  const existing = await findCaseIdsByNumber(
    facilityId,
    parsed.map((p) => p.caseNumber),
  )
  const toCreate = new Map<string, CaseFields>()
  const toUpdate = new Map<string, CaseFields>()
  const rowCounts = new Map<string, { created: number; updated: number }>()
  for (const p of parsed) {
    const counts = rowCounts.get(p.caseNumber) ?? { created: 0, updated: 0 }
    rowCounts.set(p.caseNumber, counts)
    if (existing.has(p.caseNumber)) {
      toUpdate.set(p.caseNumber, p.fields)
      counts.updated++
    } else if (toCreate.has(p.caseNumber)) {
      toCreate.set(p.caseNumber, p.fields)
      counts.updated++
    } else {
      toCreate.set(p.caseNumber, p.fields)
      counts.created++
    }
  }

  const failCase = (caseNumber: string, message: string) => {
    const counts = rowCounts.get(caseNumber)!
    const n = counts.created + counts.updated
    failed += n
    for (let i = 0; i < n; i++) errors.push(`${caseNumber}: ${message}`)
    counts.created = 0
    counts.updated = 0
  }

  const createFailures = await insertInChunks(
    [...toCreate],
    (chunk) =>
      prisma.case.createMany({
        data: chunk.map(([caseNumber, fields]) => ({ caseNumber, facilityId, ...fields })),
      }),
    ([caseNumber, fields]) =>
      prisma.case.upsert({
        where: { facilityId_caseNumber: { facilityId, caseNumber } },
        update: fields,
        create: { caseNumber, facilityId, ...fields },
      }),
  )
  for (const [[caseNumber], message] of createFailures) failCase(caseNumber, message)

  const updateRows = [...toUpdate]
  const updateOne = ([caseNumber, fields]: [string, CaseFields]) =>
    prisma.case.update({
      where: { facilityId_caseNumber: { facilityId, caseNumber } },
      data: fields,
      select: { id: true },
    })
  for (let i = 0; i < updateRows.length; i += UPDATE_CHUNK) {
    const chunk = updateRows.slice(i, i + UPDATE_CHUNK)
    try {
      await prisma.$transaction(chunk.map(updateOne))
    } catch {
      for (const entry of chunk) {
        try {
          await updateOne(entry)
        } catch (err) {
          failCase(entry[0], errorMessage(err))
        }
      }
    }
  }

  for (const counts of rowCounts.values()) {
    created += counts.created
    updated += counts.updated
  }

  await logAudit({
    userId,
    action: "cases.imported_via_mass_upload",
    entityType: "case",
    metadata: {
      created,
      updated,
      failed,
      rowCount: rows.length,
      fileName: fileName ?? null,
    },
  })

  revalidatePath("/dashboard/case-costing")
  return { created, updated, failed, errors: errors.slice(0, 10) }
}

export async function ingestCaseProceduresCSV(
  csvText: string,
  fileName?: string,
): Promise<{
  created: number
  failed: number
  caseStubsCreated: number
  errors: string[]
}> {
  const session = await requireFacility()
  await requireCanMutate()
  const facilityId = session.facility.id
  const userId = session.user.id

  const rows = parseCSV(csvText)
  if (rows.length === 0)
    return {
      created: 0,
      failed: 0,
      caseStubsCreated: 0,
      errors: ["empty file"],
    }

  const headers = Object.keys(rows[0])
  const mapping = await mapColumnsWithAI(
    headers,
    [
      { key: "caseNumber", label: "Case ID / Case Number", required: true },
      { key: "cptCode", label: "CPT Code / Procedure Code", required: true },
      {
        key: "isPrimary",
        label: "CPT Is Primary YN / Primary Procedure Flag",
        required: false,
      },
      { key: "surgeryDate", label: "Date of Surgery", required: false },
    ],
    rows,
  )

  let failed = 0
  let skippedDuplicates = 0
  const errors: string[] = []
  const parsed: Array<{
    caseNumber: string
    cptCode: string
    isPrimary: boolean
    surgeryDate: Date | null
  }> = []

  for (const row of rows) {
    const caseNumber = get(row, mapping, "caseNumber")
    const cptCode = get(row, mapping, "cptCode")
    if (!caseNumber || !cptCode) {
      failed++
      continue
    }
    parsed.push({
      caseNumber,
      cptCode,
      isPrimary: get(row, mapping, "isPrimary").toUpperCase().startsWith("Y"),
      surgeryDate: parseDate(get(row, mapping, "surgeryDate")),
    })
  }

  const existingCases = await findCaseIdsByNumber(
    facilityId,
    parsed.map((p) => p.caseNumber),
  )
  const stubDates = new Map<string, Date>()
  const eligible: typeof parsed = []
  for (const p of parsed) {
    if (existingCases.has(p.caseNumber) || stubDates.has(p.caseNumber)) {
      eligible.push(p)
    } else if (!p.surgeryDate) {
      failed++
      errors.push(`${p.caseNumber}: no surgery date and no existing case`)
    } else {
      stubDates.set(p.caseNumber, p.surgeryDate)
      eligible.push(p)
    }
  }

  const stubs = await createCaseStubs(facilityId, stubDates)
  const caseIds = new Map([...existingCases, ...stubs.ids])

  const existingCodes = new Map<string, Set<string>>()
  const ids = [...new Set(caseIds.values())]
  for (let i = 0; i < ids.length; i += LOOKUP_CHUNK) {
    const procs = await prisma.caseProcedure.findMany({
      where: { caseId: { in: ids.slice(i, i + LOOKUP_CHUNK) } },
      select: { caseId: true, cptCode: true },
    })
    for (const p of procs) {
      const set = existingCodes.get(p.caseId) ?? new Set<string>()
      set.add(p.cptCode)
      existingCodes.set(p.caseId, set)
    }
  }

  const toCreate: Array<{
    caseId: string
    cptCode: string
    caseNumber: string
    isPrimary: boolean
  }> = []
  for (const p of eligible) {
    const caseId = caseIds.get(p.caseNumber)
    if (!caseId) {
      failed++
      errors.push(
        `${p.caseNumber}/${p.cptCode}: ${stubs.failures.get(p.caseNumber) ?? "case could not be created"}`,
      )
      continue
    }
    const codes = existingCodes.get(caseId) ?? new Set<string>()
    existingCodes.set(caseId, codes)
    if (codes.has(p.cptCode)) {
      skippedDuplicates++
      continue
    }
    codes.add(p.cptCode)
    toCreate.push({ caseId, cptCode: p.cptCode, caseNumber: p.caseNumber, isPrimary: p.isPrimary })
  }

  const failures = await insertInChunks(
    toCreate,
    (chunk) =>
      prisma.caseProcedure.createMany({
        data: chunk.map(({ caseId, cptCode }) => ({ caseId, cptCode })),
      }),
    ({ caseId, cptCode }) => prisma.caseProcedure.create({ data: { caseId, cptCode } }),
  )

  const primaryByCase = new Map<string, string>()
  for (const r of toCreate) {
    const message = failures.get(r)
    if (message !== undefined) {
      failed++
      errors.push(`${r.caseNumber}/${r.cptCode}: ${message}`)
    } else if (r.isPrimary) {
      primaryByCase.set(r.caseId, r.cptCode)
    }
  }
  const casesByPrimary = new Map<string, string[]>()
  for (const [caseId, cptCode] of primaryByCase) {
    const list = casesByPrimary.get(cptCode) ?? []
    list.push(caseId)
    casesByPrimary.set(cptCode, list)
  }
  for (const [cptCode, caseIdList] of casesByPrimary) {
    await prisma.case.updateMany({
      where: { id: { in: caseIdList }, facilityId },
      data: { primaryCptCode: cptCode },
    })
  }

  const created = toCreate.length - failures.size
  const caseStubsCreated = stubs.created

  await logAudit({
    userId,
    action: "case_procedures.imported_via_mass_upload",
    entityType: "case_procedure",
    metadata: {
      created,
      failed,
      caseStubsCreated,
      skippedDuplicates,
      rowCount: rows.length,
      fileName: fileName ?? null,
    },
  })

  revalidatePath("/dashboard/case-costing")
  return { created, failed, caseStubsCreated, errors: errors.slice(0, 10) }
}

export async function ingestCaseSuppliesCSV(
  csvText: string,
  fileName?: string,
): Promise<{
  created: number
  failed: number
  casesTouched: number
  errors: string[]
}> {
  const session = await requireFacility()
  await requireCanMutate()
  const facilityId = session.facility.id
  const userId = session.user.id

  const rows = parseCSV(csvText)
  if (rows.length === 0)
    return { created: 0, failed: 0, casesTouched: 0, errors: ["empty file"] }

  const headers = Object.keys(rows[0])
  const mapping = await mapColumnsWithAI(
    headers,
    [
      { key: "caseNumber", label: "Case ID / Case Number", required: true },
      {
        key: "materialName",
        label: "Material Name / Product Description",
        required: true,
      },
      {
        key: "vendorItemNo",
        label: "Catalog Number / Vendor Item Number",
        required: false,
      },
      { key: "unitCost", label: "Unit Cost / Per-Unit Price", required: false },
      { key: "usedCost", label: "Used Cost / Total Line Cost", required: false },
      { key: "quantity", label: "Quantity Used / Count", required: false },
      { key: "manufacturer", label: "Manufacturer", required: false },
    ],
    rows,
  )

  let failed = 0
  let skippedDuplicates = 0
  const errors: string[] = []
  const parsed: Array<{
    caseNumber: string
    materialName: string
    vendorItemNo: string | null
    quantity: number
    extCost: number
  }> = []

  for (const row of rows) {
    const caseNumber = get(row, mapping, "caseNumber")
    if (!caseNumber) {
      failed++
      continue
    }
    const usedRaw = parseMoney(get(row, mapping, "usedCost"))
    const unitCost = parseMoney(get(row, mapping, "unitCost"))
    const quantity = Math.max(
      1,
      parseInt(get(row, mapping, "quantity") || "1", 10) || 1,
    )
    parsed.push({
      caseNumber,
      materialName: get(row, mapping, "materialName") || "Unknown material",
      vendorItemNo: get(row, mapping, "vendorItemNo") || null,
      quantity,
      extCost: (usedRaw > 0 ? usedRaw : unitCost * quantity) || 0,
    })
  }

  const existingCases = await findCaseIdsByNumber(
    facilityId,
    parsed.map((p) => p.caseNumber),
  )
  const stubDate = new Date()
  const stubDates = new Map<string, Date>()
  for (const p of parsed) {
    if (!existingCases.has(p.caseNumber)) stubDates.set(p.caseNumber, stubDate)
  }
  const stubs = await createCaseStubs(facilityId, stubDates)
  const caseIds = new Map([...existingCases, ...stubs.ids])

  const caseIdsTouched = new Set<string>()
  for (const p of parsed) {
    const caseId = caseIds.get(p.caseNumber)
    if (caseId) caseIdsTouched.add(caseId)
  }

  const existingKeys = new Map<string, Set<string>>()
  const touched = [...caseIdsTouched]
  for (let i = 0; i < touched.length; i += LOOKUP_CHUNK) {
    const supplies = await prisma.caseSupply.findMany({
      where: { caseId: { in: touched.slice(i, i + LOOKUP_CHUNK) } },
      select: { caseId: true, vendorItemNo: true, extendedCost: true },
    })
    for (const s of supplies) {
      const set = existingKeys.get(s.caseId) ?? new Set<string>()
      set.add(`${s.vendorItemNo ?? ""}|${Number(s.extendedCost)}`)
      existingKeys.set(s.caseId, set)
    }
  }

  const toCreate: Array<{
    caseNumber: string
    data: {
      caseId: string
      materialName: string
      vendorItemNo: string | null
      usedCost: number
      quantity: number
      extendedCost: number
    }
  }> = []
  for (const p of parsed) {
    const caseId = caseIds.get(p.caseNumber)
    if (!caseId) {
      failed++
      errors.push(
        `${p.caseNumber}: ${stubs.failures.get(p.caseNumber) ?? "case could not be created"}`,
      )
      continue
    }
    if (existingKeys.get(caseId)?.has(`${p.vendorItemNo ?? ""}|${p.extCost}`)) {
      skippedDuplicates++
      continue
    }
    toCreate.push({
      caseNumber: p.caseNumber,
      data: {
        caseId,
        materialName: p.materialName,
        vendorItemNo: p.vendorItemNo,
        usedCost: p.extCost,
        quantity: p.quantity,
        extendedCost: p.extCost,
      },
    })
  }

  const failures = await insertInChunks(
    toCreate,
    (chunk) => prisma.caseSupply.createMany({ data: chunk.map((r) => r.data) }),
    (r) => prisma.caseSupply.create({ data: r.data }),
  )
  for (const [r, message] of failures) {
    failed++
    errors.push(`${r.caseNumber}: ${message}`)
  }
  const created = toCreate.length - failures.size

  if (caseIdsTouched.size > 0) {
    const totalByCase = new Map<string, number>()
    const caseRecords: { id: string; totalReimbursement: Prisma.Decimal | null }[] = []
    for (let i = 0; i < touched.length; i += LOOKUP_CHUNK) {
      const ids = touched.slice(i, i + LOOKUP_CHUNK)
      const sums = await prisma.caseSupply.groupBy({
        by: ["caseId"],
        where: { caseId: { in: ids } },
        _sum: { extendedCost: true },
      })
      for (const s of sums) totalByCase.set(s.caseId, Number(s._sum.extendedCost ?? 0))
      caseRecords.push(
        ...(await prisma.case.findMany({
          where: { id: { in: ids }, facilityId },
          select: { id: true, totalReimbursement: true },
        })),
      )
    }
    for (let i = 0; i < caseRecords.length; i += UPDATE_CHUNK) {
      await prisma.$transaction(
        caseRecords.slice(i, i + UPDATE_CHUNK).map((cr) => {
          const total = totalByCase.get(cr.id) ?? 0
          const reimbursement = Number(cr.totalReimbursement ?? 0)
          return prisma.case.update({
            where: { id: cr.id, facilityId },
            data: { totalSpend: total, margin: reimbursement - total },
          })
        }),
      )
    }
  }

  await logAudit({
    userId,
    action: "case_supplies.imported_via_mass_upload",
    entityType: "case_supply",
    metadata: {
      created,
      failed,
      skippedDuplicates,
      casesTouched: caseIdsTouched.size,
      rowCount: rows.length,
      fileName: fileName ?? null,
    },
  })

  revalidatePath("/dashboard/case-costing")
  return {
    created,
    failed,
    casesTouched: caseIdsTouched.size,
    errors: errors.slice(0, 10),
  }
}
