import { z } from "zod"
import { emailSchema, optionalEmailSchema } from "@/lib/validators/email"
import { FacilityTypeSchema, UserRoleSchema, VendorTierSchema } from "@/lib/validators"

export const FacilityStatusSchema = z.enum(["active", "inactive", "pending"])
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

export const adminCreateUserSchema = z.object({
  name: z.string().min(2, "Name is required"),
  email: emailSchema("Invalid email"),
  role: UserRoleSchema,
  facilityIds: z.array(z.string()).default([]),
  vendorIds: z.array(z.string()).default([]),
  accessTier: z.enum(["super", "advanced", "user"]).optional(),
})

export const adminUpdateUserSchema = z.object({
  name: z.string().min(2).optional(),
  email: optionalEmailSchema(),
  role: UserRoleSchema.optional(),
  organizationId: z.string().optional(),
})

export type AdminCreateUserInput = z.infer<typeof adminCreateUserSchema>
export type AdminUpdateUserInput = z.infer<typeof adminUpdateUserSchema>
