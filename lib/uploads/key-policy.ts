export const STORAGE_FOLDERS = ["contracts", "pricing", "cog", "invoices"] as const

const KEY_TENANT_RE = /^[a-z][a-z0-9_-]*\/([^/]+)\/./

export function keyTenantSegment(key: string): string | null {
  const match = KEY_TENANT_RE.exec(key)
  if (!match) return null
  return match[1]
}

export function keyBelongsToTenant(
  key: string,
  tenantIds: readonly (string | undefined | null)[],
): boolean {
  const segment = keyTenantSegment(key)
  if (!segment) return false
  return tenantIds.some((id) => !!id && id === segment)
}
