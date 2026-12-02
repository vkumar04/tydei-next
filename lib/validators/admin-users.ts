import { z } from "zod"
import { emailSchema } from "@/lib/validators/email"
import { UserRoleSchema } from "@/lib/validators"

export const ADMIN_USERS_DEFAULT_PAGE_SIZE = 20
export const ADMIN_USERS_MAX_PAGE_SIZE = 200

export const accessTierSchema = z.enum(["super", "advanced", "user"])
export const orgRoleSchema = z.enum(["owner", "admin", "member"])

const idSchema = z.string().trim().min(1).max(64)
const nameSchema = z.string().trim().min(2, "Name is required").max(200)

export const adminUsersQuerySchema = z
  .strictObject({
    search: z.string().max(200).optional(),
    role: UserRoleSchema.optional(),
    page: z.number().int().optional(),
    pageSize: z.number().int().optional(),
    facilityId: idSchema.optional(),
    vendorId: idSchema.optional(),
  })
  .refine((q) => !(q.facilityId && q.vendorId), {
    message: "Filter by one facility or one vendor, not both.",
    path: ["vendorId"],
  })
  .transform((q) => ({
    search: q.search?.trim() ?? "",
    role: q.role,
    page: Math.max(q.page ?? 1, 1),
    pageSize: Math.min(
      Math.max(q.pageSize ?? ADMIN_USERS_DEFAULT_PAGE_SIZE, 1),
      ADMIN_USERS_MAX_PAGE_SIZE,
    ),
    tenant: q.facilityId
      ? { kind: "facility" as const, id: q.facilityId }
      : q.vendorId
        ? { kind: "vendor" as const, id: q.vendorId }
        : null,
  }))

function assertSingleTenantGrant(
  value: {
    role?: z.infer<typeof UserRoleSchema>
    facilityId?: string | null
    vendorId?: string | null
  },
  ctx: z.RefinementCtx,
): void {
  if (value.facilityId && value.vendorId) {
    ctx.addIssue({
      code: "custom",
      path: ["vendorId"],
      message: "A user belongs to exactly one facility or one vendor, not both.",
    })
    return
  }
  if (value.role === "admin" && (value.facilityId || value.vendorId)) {
    ctx.addIssue({
      code: "custom",
      path: ["role"],
      message: "Platform admins can't be scoped to a facility or vendor.",
    })
  }
  if (value.role === "facility" && value.vendorId) {
    ctx.addIssue({
      code: "custom",
      path: ["vendorId"],
      message: "A facility user must be granted a facility, not a vendor.",
    })
  }
  if (value.role === "vendor" && value.facilityId) {
    ctx.addIssue({
      code: "custom",
      path: ["facilityId"],
      message: "A vendor user must be granted a vendor, not a facility.",
    })
  }
}

export const adminCreateUserSchema = z
  .strictObject({
    name: nameSchema,
    email: emailSchema("Invalid email"),
    role: UserRoleSchema,
    facilityId: idSchema.nullish(),
    vendorId: idSchema.nullish(),
    accessTier: accessTierSchema.nullish(),
    orgRole: orgRoleSchema.nullish(),
  })
  .superRefine((value, ctx) => {
    assertSingleTenantGrant(value, ctx)
    if (value.role === "facility" && !value.facilityId) {
      ctx.addIssue({
        code: "custom",
        path: ["facilityId"],
        message: "Choose the facility this user belongs to.",
      })
    }
    if (value.role === "vendor" && !value.vendorId) {
      ctx.addIssue({
        code: "custom",
        path: ["vendorId"],
        message: "Choose the vendor this user belongs to.",
      })
    }
  })

export const adminUpdateUserSchema = z
  .strictObject({
    name: nameSchema.optional(),
    email: emailSchema("Invalid email").optional(),
    role: UserRoleSchema.optional(),
    facilityId: idSchema.nullish(),
    vendorId: idSchema.nullish(),
    accessTier: accessTierSchema.optional(),
    orgRole: orgRoleSchema.optional(),
    confirmRemoveMembership: z.boolean().optional(),
  })
  .superRefine(assertSingleTenantGrant)

export const adminSetUserAccessSchema = z
  .strictObject({
    accessTier: accessTierSchema.optional(),
    orgRole: orgRoleSchema.optional(),
  })
  .refine((v) => v.accessTier !== undefined || v.orgRole !== undefined, {
    message: "Choose an access tier or organization role to change.",
  })

export const adminUserIdSchema = idSchema
export const adminUserIdsSchema = z.array(idSchema).min(1).max(200)
export const adminSetUserActiveSchema = z.boolean()

export type AdminUsersQueryInput = z.input<typeof adminUsersQuerySchema>
export type AdminCreateUserInput = z.input<typeof adminCreateUserSchema>
export type AdminUpdateUserInput = z.input<typeof adminUpdateUserSchema>
export type AdminSetUserAccessInput = z.input<typeof adminSetUserAccessSchema>
export type AccessTierValue = z.infer<typeof accessTierSchema>
export type OrgRoleValue = z.infer<typeof orgRoleSchema>
