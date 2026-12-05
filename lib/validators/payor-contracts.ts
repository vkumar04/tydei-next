import { z } from "zod"

const calendarDate = (label: string) =>
  z
    .string()
    .trim()
    .min(1, `${label} is required`)
    .refine((v) => !Number.isNaN(new Date(v).getTime()), {
      message: `${label} must be a valid date`,
    })

const optionalRateDate = z.preprocess(
  (v) => (v === "" || v === null ? undefined : v),
  calendarDate("Rate effective date").optional(),
)

export const payorContractRateSchema = z.object({
  cptCode: z.string().trim().min(1, "CPT code is required").max(20),
  description: z.string().max(500).optional(),
  rate: z.number().finite().min(0, "Rate must be positive"),
  effectiveDate: optionalRateDate,
})

export type PayorContractRate = z.infer<typeof payorContractRateSchema>

export const importCptRateRowSchema = z
  .object({
    cpt: z.string().trim().min(1).max(20).optional(),
    cptCode: z.string().trim().min(1).max(20).optional(),
    rate: z.number().finite().min(0),
    description: z.string().max(500).optional(),
    effectiveDate: optionalRateDate,
  })
  .refine((r) => Boolean(r.cpt) || Boolean(r.cptCode), {
    message: "each rate row needs a cpt or cptCode",
  })
  .transform(
    (r): PayorContractRate => ({
      cptCode: (r.cptCode ?? r.cpt) as string,
      rate: r.rate,
      ...(r.description !== undefined && { description: r.description }),
      ...(r.effectiveDate !== undefined && { effectiveDate: r.effectiveDate }),
    }),
  )

export type ImportCptRateRowInput = z.input<typeof importCptRateRowSchema>

export const payorContractGrouperSchema = z.object({
  grouperName: z.string().min(1, "Grouper name is required"),
  rate: z.number().finite().min(0),
  cptCodes: z.array(z.string()).default([]),
})

export type PayorContractGrouper = z.infer<typeof payorContractGrouperSchema>

const multiProcedurePercent = (label: string) =>
  z
    .number()
    .finite()
    .min(0, `${label} must be at least 0`)
    .max(100, `${label} must be at most 100`)

export const multiProcedureRuleSchema = z.object({
  primaryPercent: multiProcedurePercent("Primary percent").gt(
    0,
    "Primary percent must be above 0",
  ),
  secondaryPercent: multiProcedurePercent("Secondary percent"),
  additionalPercent: multiProcedurePercent("Additional percent").nullable(),
})

export type MultiProcedureRuleInput = z.infer<typeof multiProcedureRuleSchema>

export const payorTypeSchema = z.enum([
  "commercial",
  "medicare_advantage",
  "medicaid_managed",
  "workers_comp",
])

const s3KeySchema = z
  .string()
  .min(1)
  .max(500)
  .refine((v) => !/^[a-z][a-z0-9+.-]*:/i.test(v) && !v.startsWith("//"), {
    message: "s3Key must be a storage key, not a URL",
  })

const payorContractFields = {
  payorName: z.string().trim().min(1, "Payor name is required").max(300),
  payorType: payorTypeSchema,
  facilityId: z.string().min(1, "Facility is required"),
  contractNumber: z.string().trim().max(200).optional(),
  effectiveDate: calendarDate("Effective date"),
  expirationDate: calendarDate("Expiration date"),
  status: z.string().trim().min(1).max(40),
  cptRates: z.array(payorContractRateSchema).max(20000),
  grouperRates: z.array(payorContractGrouperSchema).max(5000),
  multiProcedureRule: multiProcedureRuleSchema.nullable().optional(),
  implantPassthrough: z.boolean(),
  implantMarkup: z.number().finite().min(0).max(999.99),
  notes: z.string().max(10000).optional(),
  fileName: z.string().max(300).optional(),
  s3Key: s3KeySchema.optional(),
}

export const createPayorContractSchema = z.object({
  ...payorContractFields,
  status: payorContractFields.status.default("active"),
  cptRates: payorContractFields.cptRates.default([]),
  grouperRates: payorContractFields.grouperRates.default([]),
  implantPassthrough: payorContractFields.implantPassthrough.default(true),
  implantMarkup: payorContractFields.implantMarkup.default(0),
})

export const updatePayorContractSchema = z.object(payorContractFields).partial()

export type CreatePayorContractInput = z.input<typeof createPayorContractSchema>
export type UpdatePayorContractInput = z.input<typeof updatePayorContractSchema>

export const adminUpdatePayorContractSchema = updatePayorContractSchema.omit({
  facilityId: true,
  fileName: true,
  s3Key: true,
  cptRates: true,
})

export type AdminUpdatePayorContractInput = z.input<
  typeof adminUpdatePayorContractSchema
>

export const adminCreatePayorContractSchema = createPayorContractSchema.omit({
  fileName: true,
  s3Key: true,
})

export type AdminCreatePayorContractInput = z.input<
  typeof adminCreatePayorContractSchema
>

export const PAYOR_CONTRACT_LIST_MAX_PAGE_SIZE = 200

export const adminPayorContractListSchema = z.object({
  facilityId: z.string().min(1).optional(),
  status: z.string().trim().min(1).max(40).optional(),
  search: z.string().trim().max(200).optional(),
  page: z.number().int().min(1).max(100000).default(1),
  pageSize: z
    .number()
    .int()
    .min(1)
    .default(20)
    .transform((n) => Math.min(n, PAYOR_CONTRACT_LIST_MAX_PAGE_SIZE)),
})

export type AdminPayorContractListInput = z.input<
  typeof adminPayorContractListSchema
>
