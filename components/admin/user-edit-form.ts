import type { AdminUserRow } from "@/lib/actions/admin/users"
import type {
  AccessTierValue,
  AdminUpdateUserInput,
  OrgRoleValue,
} from "@/lib/validators/admin-users"
import type { UserRole } from "@/lib/generated/prisma/client"
import { normalizeEmail } from "@/lib/validators/email"

export interface EditForm {
  name: string
  email: string
  role: UserRole
  tenantId: string
  accessTier: AccessTierValue | ""
  orgRole: OrgRoleValue | ""
  confirmRemoveMembership: boolean
}

export function editFormFor(u: AdminUserRow): EditForm {
  const orgRole = u.orgRole?.split(":")[0]?.trim()
  return {
    name: u.name,
    email: u.email,
    role: u.role,
    tenantId: (u.role === "vendor" ? u.vendorId : u.facilityId) ?? "",
    accessTier: u.accessTier ?? "",
    orgRole:
      orgRole === "owner" || orgRole === "admin" || orgRole === "member" ? orgRole : "",
    confirmRemoveMembership: false,
  }
}

export function buildUpdateInput(original: AdminUserRow, form: EditForm): AdminUpdateUserInput {
  const input: AdminUpdateUserInput = {}
  if (form.name.trim() !== original.name.trim()) input.name = form.name.trim()
  if (normalizeEmail(form.email) !== normalizeEmail(original.email)) input.email = form.email.trim()
  const roleChanged = form.role !== original.role
  if (roleChanged) input.role = form.role
  if (form.role === "admin") {
    if (roleChanged && original.organizationName) {
      input.confirmRemoveMembership = form.confirmRemoveMembership
    }
    return input
  }
  const originalTenant = (original.role === "vendor" ? original.vendorId : original.facilityId) ?? ""
  const tenantChanged = roleChanged || form.tenantId !== originalTenant
  if (tenantChanged && form.tenantId) {
    if (form.role === "facility") input.facilityId = form.tenantId
    else input.vendorId = form.tenantId
  }
  const originalOrgRole = editFormFor(original).orgRole
  if (form.accessTier && (tenantChanged || form.accessTier !== original.accessTier)) {
    input.accessTier = form.accessTier
  }
  if (form.orgRole && (tenantChanged || form.orgRole !== originalOrgRole)) {
    input.orgRole = form.orgRole
  }
  return input
}
