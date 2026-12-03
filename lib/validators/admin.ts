import { z } from "zod"
import { optionalEmailSchema } from "@/lib/validators/email"
import { FacilityTypeSchema, VendorTierSchema } from "@/lib/validators"

export const FacilityStatusSchema = z.enum([
  "active",
  "inactive",
  "pending",
  "billing_suspended",
])

export type FacilityStatus = z.infer<typeof FacilityStatusSchema>

export const FACILITY_STATUS_LABELS: Record<FacilityStatus, string> = {
  active: "Active",
  inactive: "Inactive",
  pending: "Pending setup",
  billing_suspended: "Billing suspended",
}

export function facilityStatusLabel(status: string): string {
  const parsed = FacilityStatusSchema.safeParse(status)
  return parsed.success ? FACILITY_STATUS_LABELS[parsed.data] : "Inactive"
}
export const VendorStatusSchema = z.enum(["active", "inactive"])

const optionalText = z.string().trim().max(500).optional()

export const adminCreateFacilitySchema = z.object({
  name: z.string().trim().min(1, "Name is required").max(200),
  type: FacilityTypeSchema,
  address: optionalText,
  city: optionalText,
  state: optionalText,
  zip: optionalText,
  beds: z.number().int().min(0).optional(),
  healthSystemId: z.string().min(1).optional(),
  status: FacilityStatusSchema.optional(),
})

export const adminUpdateFacilitySchema = adminCreateFacilitySchema.partial()

export type AdminCreateFacilityInput = z.infer<typeof adminCreateFacilitySchema>
export type AdminUpdateFacilityInput = z.infer<typeof adminUpdateFacilitySchema>

export const adminCreateVendorSchema = z.object({
  name: z.string().trim().min(1, "Name is required").max(200),
  code: optionalText,
  displayName: optionalText,
  division: optionalText,
  contactName: optionalText,
  contactEmail: optionalEmailSchema(),
  contactPhone: optionalText,
  website: optionalText,
  address: optionalText,
  status: VendorStatusSchema.optional(),
  tier: VendorTierSchema.optional(),
})

export const adminUpdateVendorSchema = adminCreateVendorSchema.partial()

export type AdminCreateVendorInput = z.infer<typeof adminCreateVendorSchema>
export type AdminUpdateVendorInput = z.infer<typeof adminUpdateVendorSchema>

export const adminDeleteTenantSchema = z.object({
  id: z.string().min(1),
  confirmName: z.string(),
})

export type AdminDeleteTenantInput = z.infer<typeof adminDeleteTenantSchema>

const optionalHealthSystemText = z
  .string()
  .trim()
  .max(500)
  .optional()
  .transform((v) => (v ? v : null))

export const adminHealthSystemSchema = z.object({
  name: z.string().trim().min(1, "Name is required").max(200),
  code: z
    .string()
    .trim()
    .max(50)
    .optional()
    .transform((v) => (v ? v.toUpperCase() : null)),
  headquarters: optionalHealthSystemText,
  primaryContactEmail: optionalEmailSchema("Enter a valid email").transform((v) =>
    v ? v : null,
  ),
  phone: optionalHealthSystemText,
  website: optionalHealthSystemText,
})

export type AdminHealthSystemInput = z.input<typeof adminHealthSystemSchema>

export const adminAssignFacilityHealthSystemSchema = z.object({
  facilityId: z.string().min(1),
  healthSystemId: z.string().min(1).nullable(),
})

export type AdminAssignFacilityHealthSystemInput = z.infer<
  typeof adminAssignFacilityHealthSystemSchema
>
