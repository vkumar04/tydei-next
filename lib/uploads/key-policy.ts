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

export function safeUploadName(fileName: string): string {
  return fileName.replace(/[^a-zA-Z0-9._-]/g, "_")
}

export function isOwnContractUploadKey(key: string, userId: string, fileName: string): boolean {
  const prefix = `contracts/${userId}/`
  if (!userId || !key.startsWith(prefix)) return false
  const rest = key.slice(prefix.length)
  const stamp = /^\d{10,16}-[0-9a-f]{8}-/.exec(rest)
  return stamp !== null && rest.slice(stamp[0].length) === safeUploadName(fileName)
}
