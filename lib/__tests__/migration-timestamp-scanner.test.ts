import { describe, it, expect, afterEach } from "vitest"
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { migrationNameProblems, migrationsNotAfterBase } from "@/prisma/migration-names"

const MIGRATIONS_DIR = path.resolve(__dirname, "../../prisma/migrations")

function migrationDirectories(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
}

const tempDirs: string[] = []

function fixture(names: string[]): string {
  const dir = mkdtempSync(path.join(tmpdir(), "migration-scanner-"))
  tempDirs.push(dir)
  for (const name of names) {
    mkdirSync(path.join(dir, name))
    writeFileSync(path.join(dir, name, "migration.sql"), "SELECT 1;\n")
  }
  writeFileSync(path.join(dir, "migration_lock.toml"), "provider = \"postgresql\"\n")
  return dir
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe("prisma migration directory names", () => {
  it("every migration has a well-formed, unique timestamp", () => {
    const names = migrationDirectories(MIGRATIONS_DIR)
    expect(names.length).toBeGreaterThan(10)
    expect(migrationNameProblems(names)).toEqual([])
  })

  it("every migration directory holds a migration.sql", () => {
    const missing = migrationDirectories(MIGRATIONS_DIR).filter(
      (name) => !readdirSync(path.join(MIGRATIONS_DIR, name)).includes("migration.sql"),
    )
    expect(missing).toEqual([])
  })

  it("flags two directories sharing a timestamp", () => {
    const dir = fixture(["0_init", "20261205090000_first_change", "20261205090000_second_change"])
    expect(migrationNameProblems(migrationDirectories(dir))).toEqual([
      "timestamp 20261205090000 is shared by 20261205090000_first_change, 20261205090000_second_change",
    ])
  })

  it("flags malformed names and impossible timestamps", () => {
    const dir = fixture([
      "2026120509000_short_stamp",
      "20261205090000-dashed",
      "20261205090000_CamelCase",
      "20261205090000",
      "20261332090000_bad_month",
      "20260231090000_bad_day",
    ])
    expect(migrationNameProblems(migrationDirectories(dir)).sort()).toEqual(
      [
        "2026120509000_short_stamp: name must be <YYYYMMDDHHMMSS>_<snake_case_name>",
        "20261205090000-dashed: name must be <YYYYMMDDHHMMSS>_<snake_case_name>",
        "20261205090000_CamelCase: name must be <YYYYMMDDHHMMSS>_<snake_case_name>",
        "20261205090000: name must be <YYYYMMDDHHMMSS>_<snake_case_name>",
        "20261332090000_bad_month: 20261332090000 is not a valid UTC timestamp",
        "20260231090000_bad_day: 20260231090000 is not a valid UTC timestamp",
      ].sort(),
    )
  })

  it("flags a new migration that does not sort after the base branch's newest", () => {
    const base = ["0_init", "20261204090000_a", "20261205090000_b"]
    expect(migrationsNotAfterBase(base, [...base, "20261206090000_c"])).toEqual([])
    expect(migrationsNotAfterBase(base, [...base, "20261205090000_c", "20261204120000_d"])).toEqual([
      "20261204120000_d",
      "20261205090000_c",
    ])
    expect(migrationsNotAfterBase(base, base.slice(0, 2))).toEqual([])
  })
})
