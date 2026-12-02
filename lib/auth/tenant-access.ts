import type { UserRole } from "@/lib/generated/prisma/client"

interface TenantStatus {
  status: string
}

export interface PrimaryOrganizationTenants {
  facility: TenantStatus | null
  vendor: TenantStatus | null
}

export function tenantIsUsable(
  role: UserRole | null,
  organization: PrimaryOrganizationTenants | null | undefined,
): boolean {
  if (role === "admin") return true
  if (!organization) return true
  if (organization.facility && organization.facility.status !== "active") return false
  if (organization.vendor && organization.vendor.status !== "active") return false
  return true
}
