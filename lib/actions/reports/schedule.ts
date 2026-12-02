"use server"

import { z } from "zod"
import { prisma } from "@/lib/db"
import { requireFacility } from "@/lib/actions/auth"
import { requireCanMutate } from "@/lib/actions/auth-permissions"
import { serialize } from "@/lib/serialize"
import type { ReportType, ReportFrequency } from "@/lib/generated/prisma/client"

const SPEC_REPORT_TYPES = [
  "usage",
  "capital",
  "service",
  "tie_in",
  "grouped",
  "pricing_only",
  "discrepancy",
] as const
type SpecReportType = (typeof SPEC_REPORT_TYPES)[number]

const SPEC_FREQUENCIES = ["daily", "weekly", "monthly", "quarterly"] as const
type SpecFrequency = (typeof SPEC_FREQUENCIES)[number]

export interface CreateReportScheduleActionInput {
  name: string
  reportType: SpecReportType
  frequency: SpecFrequency
  recipients: string[]
  includeCharts?: boolean
  includeLineItems?: boolean
}

export type UpdateReportScheduleActionInput = Partial<CreateReportScheduleActionInput>

export interface ReportSchedule {
  id: string
  facilityId: string
  reportType: ReportType
  frequency: ReportFrequency
  dayOfWeek: number | null
  dayOfMonth: number | null
  emailRecipients: string[]
  isActive: boolean
  lastSentAt: string | null
  createdAt: string
  updatedAt: string
}

const createSchema = z.object({
  name: z.string().min(1, "Name is required"),
  reportType: z.enum(SPEC_REPORT_TYPES),
  frequency: z.enum(SPEC_FREQUENCIES),
  recipients: z
    .array(z.email("Invalid email"))
    .min(1, "At least one recipient is required"),
  includeCharts: z.boolean().optional(),
  includeLineItems: z.boolean().optional(),
})

const updateSchema = createSchema.partial()

function toDbReportType(type: SpecReportType): ReportType {
  switch (type) {
    case "discrepancy":
      return "spend_analysis"
    case "usage":
    case "capital":
    case "service":
    case "tie_in":
    case "grouped":
    case "pricing_only":
      return "contract_performance"
  }
}

function toDbFrequency(freq: SpecFrequency): {
  frequency: ReportFrequency
  dayOfMonth?: number | null
} {
  switch (freq) {
    case "daily":
      return { frequency: "daily" }
    case "weekly":
      return { frequency: "weekly" }
    case "monthly":
      return { frequency: "monthly" }
    case "quarterly":
      return { frequency: "monthly", dayOfMonth: 1 }
  }
}

export async function listReportSchedules(): Promise<ReportSchedule[]> {
  const { facility } = await requireFacility()

  const rows = await prisma.reportSchedule.findMany({
    where: { facilityId: facility.id },
    orderBy: { createdAt: "desc" },
  })

  return serialize(
    rows.map((r) => ({
      id: r.id,
      facilityId: r.facilityId,
      reportType: r.reportType,
      frequency: r.frequency,
      dayOfWeek: r.dayOfWeek,
      dayOfMonth: r.dayOfMonth,
      emailRecipients: r.emailRecipients,
      isActive: r.isActive,
      lastSentAt: r.lastSentAt?.toISOString() ?? null,
      createdAt: r.createdAt.toISOString(),
      updatedAt: r.updatedAt.toISOString(),
    })),
  )
}

export async function createReportSchedule(
  input: CreateReportScheduleActionInput,
): Promise<ReportSchedule> {
  const { facility } = await requireFacility()
  await requireCanMutate()
  const parsed = createSchema.parse(input)

  const { frequency, dayOfMonth } = toDbFrequency(parsed.frequency)

  const row = await prisma.reportSchedule.create({
    data: {
      facilityId: facility.id,
      reportType: toDbReportType(parsed.reportType),
      frequency,
      dayOfMonth: dayOfMonth ?? null,
      emailRecipients: parsed.recipients,
      isActive: true,
    },
  })

  return serialize({
    id: row.id,
    facilityId: row.facilityId,
    reportType: row.reportType,
    frequency: row.frequency,
    dayOfWeek: row.dayOfWeek,
    dayOfMonth: row.dayOfMonth,
    emailRecipients: row.emailRecipients,
    isActive: row.isActive,
    lastSentAt: row.lastSentAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  })
}

export async function updateReportSchedule(
  id: string,
  input: UpdateReportScheduleActionInput,
): Promise<ReportSchedule> {
  const { facility } = await requireFacility()
  await requireCanMutate()
  const parsed = updateSchema.parse(input)

  const existing = await prisma.reportSchedule.findFirst({
    where: { id, facilityId: facility.id },
    select: { id: true },
  })
  if (!existing) {
    throw new Error("Report schedule not found")
  }

  const data: {
    reportType?: ReportType
    frequency?: ReportFrequency
    dayOfMonth?: number | null
    emailRecipients?: string[]
  } = {}
  if (parsed.reportType) data.reportType = toDbReportType(parsed.reportType)
  if (parsed.frequency) {
    const mapped = toDbFrequency(parsed.frequency)
    data.frequency = mapped.frequency
    if (mapped.dayOfMonth !== undefined) data.dayOfMonth = mapped.dayOfMonth
  }
  if (parsed.recipients) data.emailRecipients = parsed.recipients

  const row = await prisma.reportSchedule.update({
    where: { id },
    data,
  })

  return serialize({
    id: row.id,
    facilityId: row.facilityId,
    reportType: row.reportType,
    frequency: row.frequency,
    dayOfWeek: row.dayOfWeek,
    dayOfMonth: row.dayOfMonth,
    emailRecipients: row.emailRecipients,
    isActive: row.isActive,
    lastSentAt: row.lastSentAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  })
}

export async function deleteReportSchedule(id: string): Promise<void> {
  const { facility } = await requireFacility()
  await requireCanMutate()

  const existing = await prisma.reportSchedule.findFirst({
    where: { id, facilityId: facility.id },
    select: { id: true },
  })
  if (!existing) {
    throw new Error("Report schedule not found")
  }

  await prisma.reportSchedule.delete({ where: { id } })
}

export async function toggleReportSchedule(id: string): Promise<ReportSchedule> {
  const { facility } = await requireFacility()
  await requireCanMutate()

  const existing = await prisma.reportSchedule.findFirst({
    where: { id, facilityId: facility.id },
    select: { id: true, isActive: true },
  })
  if (!existing) {
    throw new Error("Report schedule not found")
  }

  const row = await prisma.reportSchedule.update({
    where: { id },
    data: { isActive: !existing.isActive },
  })

  return serialize({
    id: row.id,
    facilityId: row.facilityId,
    reportType: row.reportType,
    frequency: row.frequency,
    dayOfWeek: row.dayOfWeek,
    dayOfMonth: row.dayOfMonth,
    emailRecipients: row.emailRecipients,
    isActive: row.isActive,
    lastSentAt: row.lastSentAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  })
}
