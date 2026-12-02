import { describe, expect, it } from "vitest"
import { readFileSync, readlinkSync, existsSync } from "node:fs"
import { join, resolve } from "node:path"
import { spawnSync } from "node:child_process"

const ROOT = resolve(import.meta.dirname, "..", "..", "..")

describe("toolchain integrity", () => {
  it(".bin/tsc resolves to the direct typescript dependency (no TS6 shadow)", () => {
    const shim = join(ROOT, "node_modules", ".bin", "tsc")
    if (!existsSync(shim)) return
    const target = readlinkSync(shim)
    expect(
      target,
      `.bin/tsc points at "${target}" — the @typescript/old (TS6) alias is shadowing typescript@7, so \`bunx tsc\` and \`next build\` typecheck with different compiler majors. Run \`node scripts/fix-tsc-bin.mjs\` (or \`bun install\`, which runs it as postinstall).`,
    ).toMatch(/^\.\.[/\\]typescript[/\\]/)
  })

  it("the @typescript/typescript6 compat package is installed for the repo scripts", () => {
    const pkgPath = join(
      ROOT,
      "node_modules",
      "@typescript",
      "typescript6",
      "package.json",
    )
    expect(
      existsSync(pkgPath),
      `@typescript/typescript6 is missing. scripts/lint-ai-action-error-paths.ts imports its classic compiler API (removed from typescript@7) and fails at RUNTIME only — do not remove this devDependency.`,
    ).toBe(true)
    const pkg = JSON.parse(readFileSync(pkgPath, "utf8")) as { version: string }
    expect(pkg.version).toMatch(/^6\./)
  })

  it("`bun run lint:ai` (the AI-action error-path guard) executes end to end", () => {
    const res = spawnSync("bun", ["run", "lint:ai"], {
      cwd: ROOT,
      encoding: "utf8",
      timeout: 60_000,
    })
    expect(
      res.status,
      `lint:ai exited ${res.status}:\n${res.stdout}\n${res.stderr}`,
    ).toBe(0)
    expect(res.stdout + res.stderr).toContain("lint-ai-action-error-paths: OK")
  })
})
