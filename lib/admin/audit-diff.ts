type AuditScalar = string | number | boolean | null

export type FieldChanges = Record<string, { from: AuditScalar; to: AuditScalar }>

function toScalar(value: unknown): AuditScalar {
  if (value === undefined || value === null) return null
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
    return value
  }
  if (value instanceof Date) return value.toISOString()
  return String(value)
}

export function diffFields(
  before: Record<string, unknown>,
  patch: Record<string, unknown>,
): FieldChanges {
  const changes: FieldChanges = {}
  for (const [key, next] of Object.entries(patch)) {
    if (next === undefined) continue
    const from = toScalar(before[key])
    const to = toScalar(next)
    if (from !== to) changes[key] = { from, to }
  }
  return changes
}
