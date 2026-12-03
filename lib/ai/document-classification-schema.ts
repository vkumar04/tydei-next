import { z } from "zod"

export const richClassificationSchema = z.object({
  type: z.enum([
    "contract",
    "amendment",
    "cog_data",
    "cog_report",
    "pricing_file",
    "pricing_schedule",
    "invoice",
    "purchase_order",
    "case_data",
    "case_procedures",
    "case_supplies",
    "unknown",
  ]),
  confidence: z.number().min(0).max(1),
  vendorName: z.string().nullable(),
  documentDate: z.string().nullable(),
  contractName: z.string().nullable(),
  invoiceNumber: z.string().nullable(),
  poNumber: z.string().nullable(),
  suggestedCategory: z.string().nullable(),
  dataPeriod: z.string().nullable(),
  year: z.number().int().nullable(),
  quarter: z.number().int().min(1).max(4).nullable(),
  month: z.number().int().min(1).max(12).nullable(),
  recordCount: z.number().nullable(),
  totalValue: z.number().nullable(),
  isDuplicate: z.boolean(),
  duplicateOf: z.string().nullable(),
})

export type RichClassification = z.infer<typeof richClassificationSchema>
