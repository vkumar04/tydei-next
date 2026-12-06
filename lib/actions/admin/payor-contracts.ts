"use server"

import { z } from "zod"
import { prisma } from "@/lib/db"
import { Prisma } from "@/lib/generated/prisma/client"
import { requireAdmin } from "@/lib/actions/auth"
import { logAudit } from "@/lib/audit"
import { serialize } from "@/lib/serialize"
import { toSafeResult, type SafeResult } from "@/lib/actions/safe-result"
import {
  adminCreatePayorContractSchema,
  adminPayorContractListSchema,
  adminUpdatePayorContractSchema,
  importCptRateRowSchema,
  type AdminCreatePayorContractInput,
  type AdminPayorContractListInput,
  type AdminUpdatePayorContractInput,
  type PayorContractRate,
} from "@/lib/validators/payor-contracts"
import {
  effectivePayorContractStatus,
  payorContractEffectiveStatusWhere,
  payorContractInForceWhere,
  payorDayKey,
} from "@/lib/case-costing/payor-contract-term"
import { countDistinctPayors } from "@/lib/case-costing/payor-name"
import {
  assertNoDuplicatePayorContract,
  assertPayorTermOrder,
  defaultPayorContractNumber,
  importPayorCptRatesAtomically,
  lockPayorContractRow,
  removePayorCptRateAtomically,
} from "@/lib/case-costing/payor-contract-writes"
import {
  multiProcedureRuleToJson,
  parseMultiProcedureRule,
  type MultiProcedureRule,
} from "@/lib/case-costing/multi-procedure-rule"
import {
  countStrandedPayorLinks,
  payorTermOrStatusChanged,
  type StrandedPayorLinks,
} from "@/lib/case-costing/stranded-payor-links"
import { insensitiveContains } from "@/lib/db/insensitive-equals"
import {
  mergePayorCptRates,
  payorCptRateKey,
} from "@/lib/case-costing/payor-cpt-rates-merge"
import {
  MAX_CPT_RATE,
  MAX_CPT_RATE_FILE_BYTES,
  MAX_CPT_RATE_ROWS,
  parseCptRateMatrix,
  type ParsedCptRateFile,
} from "@/lib/case-costing/cpt-rate-file"
import { parseXlsxMatrixBounded } from "@/lib/xlsx/parse-xlsx-bounded"
import { parseCsvTextToMatrixQuoted } from "@/lib/csv/parse-csv-bounded"
import { excelCellToString } from "@/lib/actions/imports/shared"

export interface PayorContractRef {
  id: string
}

export interface AdminPayorContractRow {
  id: string
  payorName: string
  payorType: string
  contractNumber: string
  facilityId: string
  facilityName: string
  effectiveDate: string
  expirationDate: string
  status: string
  storedStatus: string
  cptRateCount: number
  grouperRateCount: number
  uploadedAt: string
}

export interface AdminPayorContractList {
  contracts: AdminPayorContractRow[]
  total: number
  page: number
  pageSize: number
}

export interface AdminPayorContractStats {
  total: number
  active: number
  cptRateCount: number
  payorCount: number
  payorNames: string[]
}

export type AdminPayorContractRateRow = Omit<PayorContractRate, "rate"> & {
  rate: number | null
  rateKey: string
}

export interface AdminPayorContractDetail {
  id: string
  payorName: string
  payorType: string
  contractNumber: string
  storedStatus: string
  effectiveDate: string
  expirationDate: string
  facilityName: string
  cptRates: AdminPayorContractRateRow[]
  grouperRates: { grouperName: string; rate: number; cptCodes?: string[] }[]
  multiProcedureRule: MultiProcedureRule | null
  implantPassthrough: boolean
  implantMarkup: number
  notes: string | null
}

const idSchema = z.string().trim().min(1).max(100)

function adminRateRow(row: unknown): AdminPayorContractRateRow | null {
  if (!row || typeof row !== "object" || Array.isArray(row)) return null
  const r = row as Record<string, unknown>
  const code = r.cptCode ?? r.cpt
  const rate =
    typeof r.rate === "number" || (typeof r.rate === "string" && r.rate.trim() !== "")
      ? Number(r.rate)
      : Number.NaN
  const day = r.effectiveDate ?? r.effectiveFrom
  const effectiveDate =
    (typeof day === "string" || day instanceof Date ? payorDayKey(day) : null) ?? undefined
  return {
    cptCode: typeof code === "string" ? code.trim() : "",
    rate: Number.isFinite(rate) ? rate : null,
    ...(typeof r.description === "string" && { description: r.description }),
    ...(effectiveDate !== undefined && { effectiveDate }),
    rateKey: payorCptRateKey(r),
  }
}

function adminListWhere(
  input: { facilityId?: string; status?: string; search?: string },
  today: Date,
): Prisma.PayorContractWhereInput {
  const and: Prisma.PayorContractWhereInput[] = []
  if (input.facilityId) and.push({ facilityId: input.facilityId })
  if (input.status) and.push(payorContractEffectiveStatusWhere(input.status, today))
  if (input.search) {
    and.push({
      OR: [
        { payorName: insensitiveContains(input.search) },
        { contractNumber: insensitiveContains(input.search) },
        { facility: { name: insensitiveContains(input.search) } },
      ],
    })
  }
  return and.length > 0 ? { AND: and } : {}
}

async function rateCountsFor(
  ids: string[],
): Promise<Map<string, { cpt: number; grouper: number }>> {
  if (ids.length === 0) return new Map()
  const rows = await prisma.$queryRaw<
    { id: string; cpt: number; grouper: number }[]
  >`SELECT id,
      (CASE WHEN jsonb_typeof("cptRates") = 'array' THEN jsonb_array_length("cptRates") ELSE 0 END)::int AS cpt,
      (CASE WHEN jsonb_typeof("grouperRates") = 'array' THEN jsonb_array_length("grouperRates") ELSE 0 END)::int AS grouper
    FROM payor_contract WHERE id = ANY(${ids}::text[])`
  return new Map(
    rows.map((r) => [r.id, { cpt: Number(r.cpt), grouper: Number(r.grouper) }]),
  )
}

async function totalCptRateCount(facilityId: string | undefined): Promise<number> {
  const scope = facilityId
    ? Prisma.sql`WHERE "facilityId" = ${facilityId}`
    : Prisma.empty
  const rows = await prisma.$queryRaw<{ n: bigint | number | null }[]>`SELECT
      COALESCE(SUM(CASE WHEN jsonb_typeof("cptRates") = 'array' THEN jsonb_array_length("cptRates") ELSE 0 END), 0)::bigint AS n
    FROM payor_contract ${scope}`
  return Number(rows[0]?.n ?? 0)
}

export async function getPayorContracts(
  input: AdminPayorContractListInput = {},
): Promise<AdminPayorContractList> {
  await requireAdmin()
  const parsed = adminPayorContractListSchema.parse(input)
  const today = new Date()
  const where = adminListWhere(parsed, today)

  const [contracts, total] = await Promise.all([
    prisma.payorContract.findMany({
      where,
      select: {
        id: true,
        payorName: true,
        payorType: true,
        contractNumber: true,
        facilityId: true,
        effectiveDate: true,
        expirationDate: true,
        status: true,
        uploadedAt: true,
        facility: { select: { name: true } },
      },
      orderBy: [{ uploadedAt: "desc" }, { id: "asc" }],
      skip: (parsed.page - 1) * parsed.pageSize,
      take: parsed.pageSize,
    }),
    prisma.payorContract.count({ where }),
  ])

  const counts = await rateCountsFor(contracts.map((c) => c.id))

  return serialize({
    contracts: contracts.map((c) => ({
      id: c.id,
      payorName: c.payorName,
      payorType: String(c.payorType),
      contractNumber: c.contractNumber,
      facilityId: c.facilityId,
      facilityName: c.facility.name,
      effectiveDate: c.effectiveDate.toISOString(),
      expirationDate: c.expirationDate.toISOString(),
      status: effectivePayorContractStatus(c, today),
      storedStatus: c.status,
      cptRateCount: counts.get(c.id)?.cpt ?? 0,
      grouperRateCount: counts.get(c.id)?.grouper ?? 0,
      uploadedAt: c.uploadedAt.toISOString(),
    })),
    total,
    page: parsed.page,
    pageSize: parsed.pageSize,
  })
}

export async function getPayorContractStats(
  input: { facilityId?: string } = {},
): Promise<AdminPayorContractStats> {
  await requireAdmin()
  const facilityId = input.facilityId
    ? idSchema.parse(input.facilityId)
    : undefined
  const scope: Prisma.PayorContractWhereInput = facilityId ? { facilityId } : {}

  const [total, active, cptRateCount, names] = await Promise.all([
    prisma.payorContract.count({ where: scope }),
    prisma.payorContract.count({
      where: { AND: [scope, payorContractInForceWhere(new Date())] },
    }),
    totalCptRateCount(facilityId),
    prisma.payorContract.findMany({
      where: scope,
      select: { payorName: true },
      distinct: ["payorName"],
      orderBy: { payorName: "asc" },
    }),
  ])

  return {
    total,
    active,
    cptRateCount,
    payorCount: countDistinctPayors(names),
    payorNames: names.map((n) => n.payorName),
  }
}

export async function getPayorContractDetail(
  id: string,
): Promise<AdminPayorContractDetail> {
  await requireAdmin()
  const contractId = idSchema.parse(id)
  const c = await prisma.payorContract.findUniqueOrThrow({
    where: { id: contractId },
    select: {
      id: true,
      payorName: true,
      payorType: true,
      contractNumber: true,
      status: true,
      effectiveDate: true,
      expirationDate: true,
      cptRates: true,
      grouperRates: true,
      multiProcedureRule: true,
      implantPassthrough: true,
      implantMarkup: true,
      notes: true,
      facility: { select: { name: true } },
    },
  })
  return serialize({
    id: c.id,
    payorName: c.payorName,
    payorType: String(c.payorType),
    contractNumber: c.contractNumber,
    storedStatus: c.status,
    effectiveDate: c.effectiveDate.toISOString(),
    expirationDate: c.expirationDate.toISOString(),
    facilityName: c.facility.name,
    cptRates: Array.isArray(c.cptRates)
      ? c.cptRates
          .map((r) => adminRateRow(r))
          .filter((r): r is AdminPayorContractRateRow => r !== null)
      : [],
    grouperRates: Array.isArray(c.grouperRates)
      ? (c.grouperRates as unknown as AdminPayorContractDetail["grouperRates"])
      : [],
    multiProcedureRule: parseMultiProcedureRule(c.multiProcedureRule),
    implantPassthrough: c.implantPassthrough,
    implantMarkup: Number(c.implantMarkup),
    notes: c.notes,
  })
}

export async function createPayorContract(
  input: AdminCreatePayorContractInput,
): Promise<SafeResult<PayorContractRef>> {
  return toSafeResult("createPayorContract", {}, async () => {
    const session = await requireAdmin()
    const parsed = adminCreatePayorContractSchema.parse(input)
    assertPayorTermOrder(parsed.effectiveDate, parsed.expirationDate)
    const contractNumber =
      parsed.contractNumber?.trim() || defaultPayorContractNumber(parsed.effectiveDate)

    const contract = await prisma.$transaction(async (tx) => {
      await assertNoDuplicatePayorContract(tx, {
        facilityId: parsed.facilityId,
        payorName: parsed.payorName,
        contractNumber,
      })
      return tx.payorContract.create({
        data: {
          payorName: parsed.payorName,
          payorType: parsed.payorType,
          facilityId: parsed.facilityId,
          contractNumber,
          effectiveDate: new Date(parsed.effectiveDate),
          expirationDate: new Date(parsed.expirationDate),
          status: parsed.status,
          cptRates: parsed.cptRates as Prisma.InputJsonValue,
          grouperRates: parsed.grouperRates as Prisma.InputJsonValue,
          multiProcedureRule: multiProcedureRuleToJson(parsed.multiProcedureRule ?? null),
          implantPassthrough: parsed.implantPassthrough,
          implantMarkup: parsed.implantMarkup,
          notes: parsed.notes,
          uploadedBy: session.user.id,
        },
        select: { id: true },
      })
    })

    await logAudit({
      userId: session.user.id,
      action: "payor_contract.created",
      entityType: "payorContract",
      entityId: contract.id,
      metadata: {
        source: "admin",
        facilityId: parsed.facilityId,
        payorName: parsed.payorName,
        contractNumber,
        effectiveDate: parsed.effectiveDate,
        expirationDate: parsed.expirationDate,
        status: parsed.status,
        cptRateCount: parsed.cptRates.length,
        multiProcedureRule: parsed.multiProcedureRule ?? null,
      },
    })

    return { id: contract.id }
  })
}

const AUDITED_SCALAR_FIELDS = [
  "payorName",
  "payorType",
  "contractNumber",
  "status",
  "effectiveDate",
  "expirationDate",
  "implantPassthrough",
  "implantMarkup",
  "notes",
] as const

function auditValue(v: unknown): string | number | boolean | null {
  if (v === null || v === undefined) return null
  if (v instanceof Date) return v.toISOString().slice(0, 10)
  if (typeof v === "number" || typeof v === "boolean") return v
  if (typeof v === "object" && "toNumber" in v && typeof v.toNumber === "function") {
    return Number(v.toNumber())
  }
  return String(v)
}

export interface PayorContractUpdateResult extends PayorContractRef {
  strandedPayorLinks: StrandedPayorLinks | null
}

export async function updatePayorContract(
  id: string,
  input: AdminUpdatePayorContractInput,
): Promise<SafeResult<PayorContractUpdateResult>> {
  return toSafeResult("updatePayorContract", { payorContractId: id }, async () => {
    const session = await requireAdmin()
    const contractId = idSchema.parse(id)
    const parsed = adminUpdatePayorContractSchema.parse(input)

    const { changes, strandedPayorLinks } = await prisma.$transaction(async (tx) => {
      await lockPayorContractRow(tx, { id: contractId })
      const existing = await tx.payorContract.findUniqueOrThrow({
        where: { id: contractId },
        select: {
          id: true,
          facilityId: true,
          payorName: true,
          payorType: true,
          contractNumber: true,
          status: true,
          effectiveDate: true,
          expirationDate: true,
          implantPassthrough: true,
          implantMarkup: true,
          notes: true,
          grouperRates: true,
          multiProcedureRule: true,
        },
      })

      const data: Prisma.PayorContractUpdateInput = {}
      if (parsed.payorName !== undefined) data.payorName = parsed.payorName
      if (parsed.payorType !== undefined) data.payorType = parsed.payorType
      if (parsed.contractNumber !== undefined && parsed.contractNumber !== "")
        data.contractNumber = parsed.contractNumber
      if (parsed.status !== undefined) data.status = parsed.status
      if (parsed.effectiveDate !== undefined)
        data.effectiveDate = new Date(parsed.effectiveDate)
      if (parsed.expirationDate !== undefined)
        data.expirationDate = new Date(parsed.expirationDate)
      if (parsed.implantPassthrough !== undefined)
        data.implantPassthrough = parsed.implantPassthrough
      if (parsed.implantMarkup !== undefined) data.implantMarkup = parsed.implantMarkup
      if (parsed.notes !== undefined) data.notes = parsed.notes
      if (parsed.grouperRates !== undefined)
        data.grouperRates = parsed.grouperRates as Prisma.InputJsonValue
      if (parsed.multiProcedureRule !== undefined)
        data.multiProcedureRule = multiProcedureRuleToJson(parsed.multiProcedureRule)

      assertPayorTermOrder(
        parsed.effectiveDate ?? existing.effectiveDate,
        parsed.expirationDate ?? existing.expirationDate,
      )

      const nextPayorName = parsed.payorName ?? existing.payorName
      const nextContractNumber =
        typeof data.contractNumber === "string"
          ? data.contractNumber
          : existing.contractNumber
      if (parsed.payorName !== undefined || typeof data.contractNumber === "string") {
        await assertNoDuplicatePayorContract(tx, {
          facilityId: existing.facilityId,
          payorName: nextPayorName,
          contractNumber: nextContractNumber,
          excludeId: existing.id,
        })
      }

      const updated = await tx.payorContract.update({
        where: { id: existing.id, facilityId: existing.facilityId },
        data,
      })

      const diff: Record<string, { from: unknown; to: unknown }> = {}
      for (const field of AUDITED_SCALAR_FIELDS) {
        const from = auditValue(existing[field])
        const to = auditValue(updated[field])
        if (from !== to) diff[field] = { from, to }
      }
      if (parsed.grouperRates !== undefined) {
        diff.grouperRates = {
          from: Array.isArray(existing.grouperRates) ? existing.grouperRates.length : 0,
          to: parsed.grouperRates.length,
        }
      }
      if (parsed.multiProcedureRule !== undefined) {
        diff.multiProcedureRule = {
          from: parseMultiProcedureRule(existing.multiProcedureRule),
          to: parsed.multiProcedureRule,
        }
      }
      return {
        changes: diff,
        strandedPayorLinks: payorTermOrStatusChanged(existing, updated)
          ? await countStrandedPayorLinks(tx, updated)
          : null,
      }
    })

    await logAudit({
      userId: session.user.id,
      action: "payor_contract.updated",
      entityType: "payorContract",
      entityId: contractId,
      metadata: {
        source: "admin",
        changes,
        ...(strandedPayorLinks && { strandedPayorLinks: { ...strandedPayorLinks } }),
      } as Prisma.InputJsonValue,
    })

    return { id: contractId, strandedPayorLinks }
  })
}

export async function deletePayorContract(
  id: string,
): Promise<SafeResult<PayorContractRef>> {
  return toSafeResult("deletePayorContract", { payorContractId: id }, async () => {
    const session = await requireAdmin()
    const contractId = idSchema.parse(id)
    const deleted = await prisma.$transaction(async (tx) => {
      await lockPayorContractRow(tx, { id: contractId })
      await tx.case.updateMany({
        where: { payorContractId: contractId },
        data: { payorContractId: null, payorLinkSource: null },
      })
      return tx.payorContract.delete({
        where: { id: contractId },
        select: {
          id: true,
          facilityId: true,
          payorName: true,
          contractNumber: true,
        },
      })
    })
    await logAudit({
      userId: session.user.id,
      action: "payor_contract.deleted",
      entityType: "payorContract",
      entityId: deleted.id,
      metadata: {
        source: "admin",
        facilityId: deleted.facilityId,
        payorName: deleted.payorName,
        contractNumber: deleted.contractNumber,
      },
    })
    return { id: deleted.id }
  })
}

export interface AdminImportCptRatesResult {
  imported: number
  skipped: number
  added: number
  replaced: number
  total: number
}

const cptRateFileStatsSchema = z
  .object({
    skippedInFile: z.number().int().min(0).max(1_000_000),
    duplicateKeysInFile: z.number().int().min(0).max(1_000_000),
  })
  .optional()

export async function importCPTRates(
  contractId: string,
  rates: unknown,
  fileStats?: { skippedInFile: number; duplicateKeysInFile: number },
): Promise<SafeResult<AdminImportCptRatesResult>> {
  return toSafeResult("importCPTRates", { payorContractId: contractId }, async () => {
    const session = await requireAdmin()
    const id = idSchema.parse(contractId)
    const file = cptRateFileStatsSchema.parse(fileStats)
    if (!Array.isArray(rates)) {
      throw new Error("importCPTRates: rates must be an array")
    }
    if (rates.length > MAX_CPT_RATE_ROWS) {
      throw new Error(
        `Import at most ${MAX_CPT_RATE_ROWS.toLocaleString()} rates at a time; this request has ${rates.length.toLocaleString()}.`,
      )
    }
    const valid: PayorContractRate[] = []
    for (const row of rates) {
      const parsed = importCptRateRowSchema.safeParse(row)
      if (parsed.success && parsed.data.rate <= MAX_CPT_RATE) valid.push(parsed.data)
    }
    const skipped = rates.length - valid.length

    const result = await importPayorCptRatesAtomically({ id }, valid)

    await logAudit({
      userId: session.user.id,
      action: "payor_contract.rates_imported",
      entityType: "payorContract",
      entityId: id,
      metadata: {
        source: "admin",
        facilityId: result.facilityId,
        received: rates.length,
        skipped,
        ...(file && {
          skippedInFile: file.skippedInFile,
          duplicateKeysInFile: file.duplicateKeysInFile,
        }),
        added: result.added,
        replaced: result.replaced,
        total: result.total,
      },
    })

    return {
      imported: result.imported,
      skipped,
      added: result.added,
      replaced: result.replaced,
      total: result.total,
    }
  })
}

export interface AdminRemoveCptRateResult {
  removed: number
  total: number
}

const cptRateKeySchema = z
  .string()
  .trim()
  .min(1, "Choose the CPT rate to remove.")
  .max(100)
  .refine((k) => /^[^|]*\|[^|]*$/.test(k), "Choose the CPT rate to remove.")

export async function adminDeletePayorContractRate(
  contractId: string,
  rateKey: string,
): Promise<SafeResult<AdminRemoveCptRateResult>> {
  return toSafeResult(
    "adminDeletePayorContractRate",
    { payorContractId: contractId },
    async () => {
      const session = await requireAdmin()
      const id = idSchema.parse(contractId)
      const key = cptRateKeySchema.parse(rateKey)

      const result = await removePayorCptRateAtomically({ id }, key)

      await logAudit({
        userId: session.user.id,
        action: "payor_contract.rate_removed",
        entityType: "payorContract",
        entityId: id,
        metadata: {
          source: "admin",
          facilityId: result.facilityId,
          rateKey: key,
          removed: result.removed as Prisma.InputJsonValue[],
          total: result.total,
        },
      })

      return { removed: result.removed.length, total: result.total }
    },
  )
}

export interface AdminCptRatePreview extends ParsedCptRateFile {
  fileName: string
  existingTotal: number
  wouldAdd: number
  wouldReplace: number
}

export async function previewCPTRateFile(
  contractId: string,
  formData: FormData,
): Promise<SafeResult<AdminCptRatePreview>> {
  return toSafeResult("previewCPTRateFile", { payorContractId: contractId }, async () => {
    await requireAdmin()
    const id = idSchema.parse(contractId)
    const file = formData.get("file")
    if (!(file instanceof File)) throw new Error("Choose a CSV or .xlsx file to import.")
    if (file.size > MAX_CPT_RATE_FILE_BYTES) {
      throw new Error(
        `The file is ${(file.size / (1024 * 1024)).toFixed(1)} MB; rate files can be at most ${MAX_CPT_RATE_FILE_BYTES / (1024 * 1024)} MB.`,
      )
    }
    const ext = file.name.split(".").pop()?.toLowerCase()
    let matrix: string[][]
    if (ext === "xlsx") {
      matrix = await parseXlsxMatrixBounded(
        Buffer.from(await file.arrayBuffer()),
        (v) => excelCellToString(v).trim(),
      )
    } else if (ext === "csv") {
      matrix = parseCsvTextToMatrixQuoted(await file.text())
    } else {
      throw new Error("Upload a .csv or .xlsx file. Save a legacy .xls workbook as .xlsx first.")
    }
    const parsed = parseCptRateMatrix(matrix)
    const contract = await prisma.payorContract.findUnique({
      where: { id },
      select: { cptRates: true },
    })
    if (!contract) throw new Error("Payor contract not found")
    const merged = mergePayorCptRates(contract.cptRates, parsed.rates)
    return {
      ...parsed,
      fileName: file.name,
      existingTotal: Array.isArray(contract.cptRates) ? contract.cptRates.length : 0,
      wouldAdd: merged.added,
      wouldReplace: merged.replaced,
    }
  })
}

export async function assignPayorContractToFacility(
  contractId: string,
  facilityId: string,
): Promise<SafeResult<PayorContractRef>> {
  return toSafeResult(
    "assignPayorContractToFacility",
    { payorContractId: contractId, facilityId },
    async () => {
      const session = await requireAdmin()
      const id = idSchema.parse(contractId)
      const targetFacilityId = idSchema.parse(facilityId)

      const fromFacilityId = await prisma.$transaction(async (tx) => {
        await lockPayorContractRow(tx, { id })
        const existing = await tx.payorContract.findUniqueOrThrow({
          where: { id },
          select: { id: true, facilityId: true, payorName: true, contractNumber: true },
        })
        await tx.facility.findUniqueOrThrow({
          where: { id: targetFacilityId },
          select: { id: true },
        })
        await assertNoDuplicatePayorContract(tx, {
          facilityId: targetFacilityId,
          payorName: existing.payorName,
          contractNumber: existing.contractNumber,
          excludeId: existing.id,
        })
        if (existing.facilityId !== targetFacilityId) {
          await tx.case.updateMany({
            where: { payorContractId: existing.id, facilityId: existing.facilityId },
            data: { payorContractId: null, payorLinkSource: null },
          })
        }
        await tx.payorContract.update({
          where: { id: existing.id, facilityId: existing.facilityId },
          data: { facilityId: targetFacilityId },
        })
        return existing.facilityId
      })

      await logAudit({
        userId: session.user.id,
        action: "payor_contract.reassigned",
        entityType: "payorContract",
        entityId: id,
        metadata: {
          source: "admin",
          changes: { facilityId: { from: fromFacilityId, to: targetFacilityId } },
        },
      })

      return { id }
    },
  )
}
