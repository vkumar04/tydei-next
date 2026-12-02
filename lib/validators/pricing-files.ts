import { z } from "zod"
import { createPaginationSchema } from "./pagination"

export const pricingFileInputSchema = z.object({
  vendorItemNo: z.string().min(1, "Vendor item number is required"),
  manufacturerNo: z.string().optional(),
  productDescription: z.string().min(1, "Description is required"),
  listPrice: z.number().optional(),
  contractPrice: z.number().optional(),
  effectiveDate: z.string().min(1, "Effective date is required"),
  expirationDate: z.string().optional(),
  category: z.string().optional(),
  uom: z.string().default("EA"),
  carveOut: z.boolean().optional(),
})

export type PricingFileInput = z.infer<typeof pricingFileInputSchema>

export const pricingFiltersSchema = z.object({
  facilityId: z.string().optional(),
  vendorId: z.string().optional(),
  ...createPaginationSchema(10000),
})

export type PricingFilters = z.infer<typeof pricingFiltersSchema>

export const bulkImportPricingSchema = z.object({
  vendorId: z.string().min(1),
  facilityId: z.string().min(1),
  records: z.array(pricingFileInputSchema).min(1),
  categoryRemap: z.record(z.string(), z.string()).optional(),
})

export type BulkImportPricingInput = z.infer<typeof bulkImportPricingSchema>
