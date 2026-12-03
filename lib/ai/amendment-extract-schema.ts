import { z } from "zod"

export const amendmentChangeSchema = z.object({
  field: z.string(),
  label: z.string(),
  oldValue: z.string(),
  newValue: z.string(),
  type: z.enum(["modified", "added", "removed"]),
})

export const extractedAmendmentSchema = z.object({
  effectiveDate: z.string().nullable(),
  changes: z.array(amendmentChangeSchema),
})

export type AmendmentChange = z.infer<typeof amendmentChangeSchema>
export type ExtractedAmendment = z.infer<typeof extractedAmendmentSchema>
