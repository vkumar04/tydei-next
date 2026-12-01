import { describe, expect, it } from "vitest"
import { readFileSync, readdirSync, statSync } from "node:fs"
import { join, relative } from "node:path"

const ROOT = join(__dirname, "..", "..", "..")
const SCAN_ROOTS = ["lib", "app"]

const ALLOWED: Record<string, string> = {
  "lib/contracts/recompute/after-cog-change.ts": "engine: matching and accrual select by stored status",
  "lib/contracts/refresh-metrics-for-vendor.ts": "engine: metric refresh",
  "lib/actions/cog-match.ts": "engine: COG matching",
  "lib/actions/cog-import.ts": "engine: import matching",
  "lib/actions/cog-import/backfill.ts": "engine: import backfill",
  "lib/actions/cog-category-mapping.ts": "engine: category remap recompute",
  "lib/actions/contracts/category-suggestions.ts": "engine: category suggestions",
  "lib/actions/notifications.ts": "expiry emails are bounded by expirationDate >= now",
  "lib/actions/reports.ts": "report contract set: pending product decision on lapsed contracts",
  "lib/actions/vendor-reports/contracts-list.ts": "report contract set: pending product decision on lapsed contracts",
  "lib/actions/vendor-reports/report-data.ts": "report contract set: pending product decision on lapsed contracts",
}

const CALL = /(?:prisma|tx)\.contract\.(?:findMany|findFirst|findFirstOrThrow|count|groupBy|aggregate)\(/g
const STORED_ACTIVE = /status:\s*"active"/
const STORED_ACTIVE_OR_EXPIRING = /status:\s*\{\s*in:\s*\[\s*"active",\s*"expiring"\s*\]\s*\}/

function files(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name === "generated" || name === "__tests__") continue
    const path = join(dir, name)
    if (statSync(path).isDirectory()) files(path, out)
    else if (/\.(ts|tsx)$/.test(name) && !/\.test\./.test(name)) out.push(path)
  }
  return out
}

function violations(): string[] {
  const found: string[] = []
  for (const root of SCAN_ROOTS) {
    for (const path of files(join(ROOT, root))) {
      const rel = relative(ROOT, path)
      if (ALLOWED[rel]) continue
      const src = readFileSync(path, "utf8")
      for (const m of src.matchAll(CALL)) {
        let i = (m.index ?? 0) + m[0].length
        let depth = 1
        while (i < src.length && depth > 0) {
          if (src[i] === "(") depth++
          else if (src[i] === ")") depth--
          i++
        }
        const call = src.slice(m.index, i)
        if (STORED_ACTIVE.test(call) || STORED_ACTIVE_OR_EXPIRING.test(call)) {
          found.push(`${rel}:${src.slice(0, m.index).split("\n").length}`)
        }
      }
    }
  }
  return found
}

describe("contract queries use the lifecycle helpers, not the stored status alone", () => {
  it("no display query filters contracts on the stored status column", () => {
    expect(violations()).toEqual([])
  })

  it("every allowlisted file still exists", () => {
    for (const rel of Object.keys(ALLOWED)) {
      expect(() => statSync(join(ROOT, rel)), rel).not.toThrow()
    }
  })
})
