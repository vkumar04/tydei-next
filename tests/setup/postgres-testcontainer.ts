import { PostgreSqlContainer, StartedPostgreSqlContainer } from "@testcontainers/postgresql"
import { execSync } from "node:child_process"

interface TestDbContext {
  container: StartedPostgreSqlContainer
  databaseUrl: string
}

const POSTGRES_IMAGE = "postgres:18.7-alpine"
const RYUK_IMAGE = "testcontainers/ryuk:0.14.0"

function ensureImagesAvailable(): void {
  const missing: string[] = []
  for (const image of [POSTGRES_IMAGE, RYUK_IMAGE]) {
    try {
      execSync(`docker image inspect ${image}`, { stdio: "ignore", timeout: 15_000 })
      continue
    } catch {
      try {
        execSync(`docker pull ${image}`, { stdio: "ignore", timeout: 180_000 })
      } catch {
        missing.push(image)
      }
    }
  }
  if (missing.length === 0) return

  throw new Error(
    [
      `testcontainers needs these images, and pulling them failed:`,
      ...missing.map((m) => `  - ${m}`),
      ``,
      `The usual cause on macOS is a wedged Docker credential helper. It`,
      `hangs instead of failing, so docker kills it and reports:`,
      ``,
      `    error getting credentials - err: signal: terminated, out: \`\``,
      ``,
      `THE FIX — set the credential store to osxkeychain in`,
      `~/.docker/config.json:`,
      ``,
      `    "credsStore": "osxkeychain"     (was: "desktop")`,
      ``,
      `"desktop" proxies to the macOS keychain and can wedge; "osxkeychain"`,
      `talks to it directly. Verified 2026-07-26: desktop hung >20s,`,
      `osxkeychain returned in 0.017s and pulls worked immediately.`,
      `Switching stores may require re-login to private registries.`,
      ``,
      `Restarting Docker Desktop does NOT fix it — a full quit-and-relaunch`,
      `left the helper hanging identically.`,
      ``,
      `To unblock this run without touching your config at all:`,
      ``,
      `  mkdir -p /tmp/dockercfg && echo '{}' > /tmp/dockercfg/config.json`,
      missing
        .map((m) => `  DOCKER_CONFIG=/tmp/dockercfg docker pull ${m}`)
        .join("\n"),
    ].join("\n"),
  )
}

export async function setupTestDb(): Promise<TestDbContext> {
  ensureImagesAvailable()

  const container = await new PostgreSqlContainer(POSTGRES_IMAGE)
    .withDatabase("tydei_test")
    .withUsername("test")
    .withPassword("test")
    .start()

  const databaseUrl = container.getConnectionUri()

  execSync(
    `bunx prisma migrate deploy --config=prisma/prisma.config.ts`,
    {
      env: { ...process.env, DATABASE_URL: databaseUrl },
      stdio: "inherit",
    },
  )

  return { container, databaseUrl }
}

export async function teardownTestDb(ctx: TestDbContext): Promise<void> {
  await ctx.container.stop()
}
