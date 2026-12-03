const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"])
const DISPOSABLE_NAME_TOKENS = new Set(["test", "e2e", "tmp"])

export type SeedGuardDecision = { allowed: true; reason: string } | { allowed: false; reason: string }

type SeedTarget = { host: string; database: string }

function parseTarget(databaseUrl: string): SeedTarget | null {
  try {
    const url = new URL(databaseUrl)
    const database = decodeURIComponent(url.pathname.replace(/^\//, ""))
    return { host: url.hostname.toLowerCase(), database }
  } catch {
    return null
  }
}

export function isDisposableDatabaseName(database: string): boolean {
  return database
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .some((token) => DISPOSABLE_NAME_TOKENS.has(token))
}

export function seedGuardDecision(env: Readonly<Record<string, string | undefined>>): SeedGuardDecision {
  const databaseUrl = env.DATABASE_URL
  if (!databaseUrl) return { allowed: false, reason: "DATABASE_URL is not set." }
  const target = parseTarget(databaseUrl)
  if (!target || !target.database) {
    return { allowed: false, reason: "DATABASE_URL could not be parsed into a host and database name." }
  }
  const where = `database "${target.database}" on ${target.host}`
  if (env.ALLOW_SEED === "1") return { allowed: true, reason: `ALLOW_SEED=1 is set; seeding ${where}.` }
  if (LOCAL_HOSTS.has(target.host) && isDisposableDatabaseName(target.database)) {
    return { allowed: true, reason: `${where} is a local disposable database; seeding it.` }
  }
  return {
    allowed: false,
    reason: `${where} is not both on localhost and named as disposable (a test, e2e or tmp name part).`,
  }
}

export function seedRefusalMessage(reason: string): string {
  return [
    "Refusing to seed: the seed starts by deleting every row in the database.",
    reason,
    "To seed anyway, confirm the target is yours to wipe and run:",
    "  ALLOW_SEED=1 bun run db:seed",
    "Without ALLOW_SEED=1 the seed runs only against localhost with a database name containing test, e2e or tmp.",
  ].join("\n")
}
