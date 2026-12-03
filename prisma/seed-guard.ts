const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"])
const DISPOSABLE_NAME_TOKENS = new Set(["test", "e2e", "tmp"])
const RAILWAY_HOST_SUFFIXES = ["rlwy.net", "railway.internal", "up.railway.app"]
const NO_HOST = "no-host.invalid"
const CONSENT_VARS = ["ALLOW_SEED", "ALLOW_REMOTE_SEED"] as const

export type SeedGuardDecision = { allowed: true; reason: string } | { allowed: false; reason: string }

export type SeedEnvFiles = Readonly<Record<string, string>>

type SeedTarget = { host: string; database: string }

type ParsedTarget = { ok: true; target: SeedTarget } | { ok: false; reason: string }

function normalizeHost(host: string): string {
  return host.trim().toLowerCase().replace(/^\[(.*)\]$/, "$1")
}

function parseTarget(databaseUrl: string): ParsedTarget {
  let url: URL
  try {
    url = new URL(databaseUrl.replace(/^([a-z][a-z0-9+.-]*:\/\/(?:[^@/?#]*@)?)(?=[/?#])/i, `$1${NO_HOST}`))
  } catch {
    return { ok: false, reason: "DATABASE_URL could not be parsed into a host and database name." }
  }
  const database = decodeURIComponent(url.pathname.replace(/^\//, ""))
  const parsedHost = normalizeHost(decodeURIComponent(url.hostname))
  const urlHost = parsedHost === NO_HOST ? "" : parsedHost
  const queryHostRaw = url.searchParams.get("host")
  const queryHost = queryHostRaw === null ? "" : normalizeHost(queryHostRaw)
  if (urlHost && queryHost && urlHost !== queryHost) {
    return {
      ok: false,
      reason: `DATABASE_URL names two hosts (${urlHost} and ?host=${queryHost}); refusing because the seed cannot tell which one it would wipe.`,
    }
  }
  const host = queryHost || urlHost
  if (!host) return { ok: false, reason: "DATABASE_URL has no host." }
  if (host.includes(",")) {
    return { ok: false, reason: `DATABASE_URL lists several hosts (${host}); seed one database at a time.` }
  }
  if (!database) return { ok: false, reason: "DATABASE_URL has no database name." }
  return { ok: true, target: { host, database } }
}

export function isLocalHost(host: string): boolean {
  const h = normalizeHost(host)
  return LOCAL_HOSTS.has(h) || h.startsWith("/")
}

export function isRailwayHost(host: string): boolean {
  const h = normalizeHost(host)
  return RAILWAY_HOST_SUFFIXES.some((suffix) => h === suffix || h.endsWith(`.${suffix}`))
}

export function isDisposableDatabaseName(database: string): boolean {
  return database
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .some((token) => DISPOSABLE_NAME_TOKENS.has(token))
}

export function envFileDefines(content: string, name: string): boolean {
  const pattern = new RegExp(`^\\s*(?:export\\s+)?${name}\\s*=`)
  return content.split(/\r?\n/).some((line) => pattern.test(line))
}

export function isLoadedEnvFileName(fileName: string): boolean {
  return /^\.env(\..+)?$/.test(fileName) && !/\.(example|sample|template)$/.test(fileName)
}

function consentFromEnvFile(envFiles: SeedEnvFiles): string | null {
  for (const [fileName, content] of Object.entries(envFiles)) {
    if (!isLoadedEnvFileName(fileName)) continue
    for (const name of CONSENT_VARS) {
      if (envFileDefines(content, name)) return `${name} is set in ${fileName}`
    }
  }
  return null
}

export function seedGuardDecision(
  env: Readonly<Record<string, string | undefined>>,
  envFiles: SeedEnvFiles = {},
): SeedGuardDecision {
  const fromFile = consentFromEnvFile(envFiles)
  if (fromFile) {
    return {
      allowed: false,
      reason: `${fromFile}. Bun loads .env files automatically, so consent written there applies to every run; remove it and pass it on the command line for this one run.`,
    }
  }
  const databaseUrl = env.DATABASE_URL
  if (!databaseUrl) return { allowed: false, reason: "DATABASE_URL is not set." }
  const parsed = parseTarget(databaseUrl)
  if (!parsed.ok) return { allowed: false, reason: parsed.reason }
  const { host, database } = parsed.target
  const where = `database "${database}" on ${host}`
  if (isRailwayHost(host)) {
    return { allowed: false, reason: `${where} is a Railway host; the seed never runs against a deployed database.` }
  }
  const local = isLocalHost(host)
  if (!local) {
    if (env.ALLOW_SEED === "1" && env.ALLOW_REMOTE_SEED === host) {
      return { allowed: true, reason: `ALLOW_SEED=1 and ALLOW_REMOTE_SEED=${host} are set; seeding ${where}.` }
    }
    return {
      allowed: false,
      reason: `${where} is not local; a remote seed needs ALLOW_SEED=1 and ALLOW_REMOTE_SEED=${host}.`,
    }
  }
  if (env.ALLOW_SEED === "1") return { allowed: true, reason: `ALLOW_SEED=1 is set; seeding ${where}.` }
  if (isDisposableDatabaseName(database)) {
    return { allowed: true, reason: `${where} is a local disposable database; seeding it.` }
  }
  return {
    allowed: false,
    reason: `${where} is local but not named as disposable (a test, e2e or tmp name part).`,
  }
}

export function seedRefusalMessage(reason: string): string {
  return [
    "Refusing to seed: the seed starts by deleting every row in the database.",
    reason,
    "To seed a local database, confirm it is yours to wipe and run:",
    "  ALLOW_SEED=1 bun run db:seed",
    "Without ALLOW_SEED=1 the seed runs only against a local database whose name contains test, e2e or tmp.",
    "A remote host also needs ALLOW_REMOTE_SEED=<that exact hostname>; Railway hosts are always refused.",
  ].join("\n")
}
