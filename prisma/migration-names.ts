export const BASELINE_MIGRATION = "0_init"

export const MIGRATION_NAME_PATTERN = /^(\d{14})_[a-z0-9]+(?:_[a-z0-9]+)*$/

export function migrationTimestamp(name: string): string | null {
  const match = MIGRATION_NAME_PATTERN.exec(name)
  return match ? match[1] : null
}

function isRealTimestamp(ts: string): boolean {
  const year = Number(ts.slice(0, 4))
  const month = Number(ts.slice(4, 6))
  const day = Number(ts.slice(6, 8))
  const hour = Number(ts.slice(8, 10))
  const minute = Number(ts.slice(10, 12))
  const second = Number(ts.slice(12, 14))
  if (year < 2000 || month < 1 || month > 12 || hour > 23 || minute > 59 || second > 59) return false
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate()
  return day >= 1 && day <= daysInMonth
}

export function migrationNameProblems(names: readonly string[]): string[] {
  const problems: string[] = []
  const byTimestamp = new Map<string, string[]>()
  for (const name of names) {
    if (name === BASELINE_MIGRATION) continue
    const ts = migrationTimestamp(name)
    if (!ts) {
      problems.push(`${name}: name must be <YYYYMMDDHHMMSS>_<snake_case_name>`)
      continue
    }
    if (!isRealTimestamp(ts)) {
      problems.push(`${name}: ${ts} is not a valid UTC timestamp`)
      continue
    }
    byTimestamp.set(ts, [...(byTimestamp.get(ts) ?? []), name])
  }
  for (const [ts, group] of byTimestamp) {
    if (group.length > 1) problems.push(`timestamp ${ts} is shared by ${group.sort().join(", ")}`)
  }
  return problems
}

export function newestMigrationTimestamp(names: readonly string[]): string | null {
  let newest: string | null = null
  for (const name of names) {
    const ts = migrationTimestamp(name)
    if (ts && (newest === null || ts > newest)) newest = ts
  }
  return newest
}

export function migrationsNotAfterBase(baseNames: readonly string[], headNames: readonly string[]): string[] {
  const base = new Set(baseNames)
  const newestBase = newestMigrationTimestamp(baseNames)
  if (newestBase === null) return []
  return headNames
    .filter((name) => !base.has(name) && name !== BASELINE_MIGRATION)
    .filter((name) => {
      const ts = migrationTimestamp(name)
      return ts === null || ts <= newestBase
    })
    .sort()
}
