"use server"

import { z } from "zod"
import { prisma } from "@/lib/db"
import { requireAdmin } from "@/lib/actions/auth"
import type {
  CreatePayorContractInput,
  UpdatePayorContractInput,
  PayorContractRate,
} from "@/lib/validators/payor-contracts"
import { serialize } from "@/lib/serialize"

const importCptRateRowSchema = z
  .object({
    cpt: z.string().min(1).optional(),
    cptCode: z.string().min(1).optional(),
    rate: z.number().finite(),
    description: z.string().optional(),
    effectiveDate: z.string().optional(),
  })
  .refine((r) => Boolean(r.cpt) || Boolean(r.cptCode), {
    message: "each rate row needs a cpt or cptCode",
  })

type ImportCptRateRow = z.infer<typeof importCptRateRowSchema>

export async function getPayorContracts(input: {
  facilityId?: string
  status?: string
  page?: number
  pageSize?: number
}) {
  await requireAdmin()
  const { facilityId, status, page = 1, pageSize = 20 } = input

  const where: Record<string, unknown> = {}
  if (facilityId) where.facilityId = facilityId
  if (status) where.status = status

  const [contracts, total] = await Promise.all([
    prisma.payorContract.findMany({
      where,
      include: { facility: { select: { name: true } } },
      orderBy: { uploadedAt: "desc" },
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    prisma.payorContract.count({ where }),
  ])

  return serialize({
    contracts: contracts.map((c) => ({
      ...c,
      effectiveDate: c.effectiveDate.toISOString(),
      expirationDate: c.expirationDate.toISOString(),
      uploadedAt: c.uploadedAt.toISOString(),
      implantMarkup: Number(c.implantMarkup),
      facilityName: c.facility.name,
    })),
    total,
  })
}

export async function createPayorContract(input: CreatePayorContractInput) {
  await requireAdmin()

  const contract = await prisma.payorContract.create({
    data: {
      payorName: input.payorName,
      payorType: input.payorType,
      facilityId: input.facilityId,
      contractNumber:
        input.contractNumber?.trim() || `${input.payorName} (${input.effectiveDate})`,
      effectiveDate: new Date(input.effectiveDate),
      expirationDate: new Date(input.expirationDate),
      status: input.status ?? "active",
      cptRates: JSON.parse(JSON.stringify(input.cptRates)),
      grouperRates: JSON.parse(JSON.stringify(input.grouperRates)),
      implantPassthrough: input.implantPassthrough,
      implantMarkup: input.implantMarkup,
      notes: input.notes,
    },
  })
  return serialize(contract)
}

export async function updatePayorContract(id: string, input: UpdatePayorContractInput) {
  await requireAdmin()

  const data: Record<string, unknown> = { ...input }
  if (input.effectiveDate) data.effectiveDate = new Date(input.effectiveDate)
  if (input.expirationDate) data.expirationDate = new Date(input.expirationDate)
  if (input.cptRates) data.cptRates = JSON.parse(JSON.stringify(input.cptRates))
  if (input.grouperRates) data.grouperRates = JSON.parse(JSON.stringify(input.grouperRates))

  const contract = await prisma.payorContract.update({ where: { id }, data })
  return serialize(contract)
}

export async function deletePayorContract(id: string) {
  await requireAdmin()

  await prisma.payorContract.delete({ where: { id } })
}

export async function importCPTRates(contractId: string, rates: PayorContractRate[]) {
  await requireAdmin()

  if (!Array.isArray(rates)) {
    throw new Error("importCPTRates: rates must be an array")
  }
  const validRates: ImportCptRateRow[] = []
  for (const row of rates) {
    const parsed = importCptRateRowSchema.safeParse(row)
    if (parsed.success) validRates.push(parsed.data)
  }
  const skipped = rates.length - validRates.length

  const contract = await prisma.payorContract.findUniqueOrThrow({
    where: { id: contractId },
  })

  const existingRates = (contract.cptRates as unknown as ImportCptRateRow[]) ?? []
  const mergedRates = [...existingRates, ...validRates]

  await prisma.payorContract.update({
    where: { id: contractId },
    data: { cptRates: JSON.parse(JSON.stringify(mergedRates)) },
  })

  return { imported: validRates.length, skipped }
}

export async function assignPayorContractToFacility(contractId: string, facilityId: string) {
  await requireAdmin()

  await prisma.payorContract.update({
    where: { id: contractId },
    data: { facilityId },
  })
}
