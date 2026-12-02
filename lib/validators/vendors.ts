import { z } from "zod"
import { optionalEmailSchema } from "@/lib/validators/email"
import { createPaginationSchema } from "./pagination"
import { VendorTierSchema } from "@/lib/validators"

export const createVendorSchema = z.object({
  name: z.string().min(1, "Vendor name is required"),
  code: z.string().optional(),
  displayName: z.string().optional(),
  division: z.string().optional(),
  contactName: z.string().optional(),
  contactEmail: optionalEmailSchema("Invalid email"),
  contactPhone: z.string().optional(),
  website: z.url("Invalid URL").optional().or(z.literal("")),
  address: z.string().optional(),
  tier: VendorTierSchema,
})

export type CreateVendorInput = z.infer<typeof createVendorSchema>

export const updateVendorSchema = createVendorSchema.partial()

export type UpdateVendorInput = z.infer<typeof updateVendorSchema>

export const VENDOR_MAX_PAGE_SIZE = 100

export const VENDOR_PAGE_SIZE = 25

export const vendorFiltersSchema = z.object({
  search: z.string().optional(),
  status: z.string().optional(),
  ...createPaginationSchema(VENDOR_MAX_PAGE_SIZE),
})

export type VendorFilters = z.infer<typeof vendorFiltersSchema>
