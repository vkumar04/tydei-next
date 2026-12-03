import { execFileSync } from "node:child_process"
import { readdirSync } from "node:fs"
import path from "node:path"
import { migrationsNotAfterBase, newestMigrationTimestamp } from "../prisma/migration-names"

const baseRef = process.argv[2] ?? process.env.MIGRATION_BASE_REF
if (!baseRef) {
  console.error("usage: bun scripts/check-migration-order.ts <base-ref>   (e.g. origin/dev)")
  process.exit(2)
}

const repoRoot = path.resolve(import.meta.dirname, "..")

const baseNames = execFileSync("git", ["ls-tree", "-d", "--name-only", `${baseRef}:prisma/migrations`], {
  cwd: repoRoot,
  encoding: "utf8",
})
  .split("\n")
  .filter(Boolean)

const headNames = readdirSync(path.join(repoRoot, "prisma/migrations"), { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name)

const offenders = migrationsNotAfterBase(baseNames, headNames)
const newestBase = newestMigrationTimestamp(baseNames)

if (offenders.length > 0) {
  console.error(`New migrations must have a timestamp after ${newestBase}, the newest on ${baseRef}:`)
  for (const name of offenders) console.error(`  ${name}`)
  console.error("Rename the directory with a fresh timestamp (keep it unique across open PRs).")
  process.exit(1)
}

console.info(`Migration order OK against ${baseRef} (newest base timestamp ${newestBase}).`)
