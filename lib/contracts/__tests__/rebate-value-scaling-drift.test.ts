import { describe, it, expect } from "vitest"
import { promises as fs } from "fs"
import path from "path"

const REPO_ROOT = path.resolve(__dirname, "../../..")

const ALLOWLIST = new Set<string>([
  "lib/contracts/rebate-value-normalize.ts",
  "lib/rebates/calculate.ts",
  "lib/rebates/engine/spend-rebate.ts",
  "lib/rebates/engine/volume-rebate.ts",
  "lib/rebates/engine/market-share-rebate.ts",
  "lib/rebates/engine/market-share-price-reduction.ts",
  "lib/rebates/engine/tier-price-reduction.ts",
  "lib/rebates/engine/capitated.ts",
  "lib/rebates/engine/carve-out.ts",
  "lib/rebates/engine/tie-in-capital.ts",
  "lib/rebates/engine/amortization.ts",
  "lib/rebates/engine/shared/cumulative.ts",
  "lib/rebates/engine/shared/marginal.ts",
  "lib/rebates/engine/shared/determine-tier.ts",
  "lib/rebates/engine/shared/sort-tiers.ts",
  "lib/rebates/engine/types.ts",
  "lib/rebates/engine/index.ts",
  "lib/contracts/tier-rebate-label.ts",
])

const ALLOWLIST_PREFIXES = [
  "lib/__tests__/",
  "lib/contracts/__tests__/",
  "lib/rebates/__tests__/",
  "lib/rebates/engine/__tests__/",
  "lib/actions/__tests__/",
  "lib/reports/__tests__/",
  "components/contracts/__tests__/",
  "lib/generated/",
  ".next/",
  ".claude/",
  ".worktrees/",
  "node_modules/",
  "scripts/",
  "prisma/",
  "docs/",
]

const UNSAFE_PATTERNS: Array<{ pattern: RegExp; description: string }> = [
  {
    pattern: /\$\{[^}]*\.rebateValue[^}]*\}\s*%/g,
    description: "${*.rebateValue}% — fraction interpolated as percent without scaling",
  },
  {
    pattern: /\.rebateValue\s*\)?\s*\.toFixed\(\d+\)\s*\}\s*%/g,
    description: "*.rebateValue).toFixed(N)}% — fraction formatted as percent without scaling",
  },
]

async function walk(dir: string, out: string[] = []): Promise<string[]> {
  const entries = await fs.readdir(dir, { withFileTypes: true })
  for (const entry of entries) {
    const full = path.join(dir, entry.name)
    const rel = path.relative(REPO_ROOT, full)
    if (
      ALLOWLIST_PREFIXES.some(
        (prefix) => rel === prefix.slice(0, -1) || rel.startsWith(prefix),
      )
    ) {
      continue
    }
    if (entry.isDirectory()) {
      await walk(full, out)
    } else if (
      entry.isFile() &&
      (entry.name.endsWith(".ts") || entry.name.endsWith(".tsx"))
    ) {
      out.push(rel)
    }
  }
  return out
}

describe("rebateValue scaling drift scanner (Charles 2026-04-25)", () => {
  it("no file outside the allowlist reads rebateValue raw", async () => {
    const candidates = await walk(REPO_ROOT)
    const violations: Array<{
      file: string
      line: number
      snippet: string
      kind: string
    }> = []

    for (const rel of candidates) {
      if (ALLOWLIST.has(rel)) continue
      const text = await fs.readFile(path.join(REPO_ROOT, rel), "utf-8")
      const lines = text.split("\n")
      const SAFETY_HELPERS = [
        "toDisplayRebateValue",
        "scaleRebateValueForEngine",
        "formatTierRebateLabel",
        "computeRebateFromPrismaTiers",
      ]
      const isSafeNear = (lineIdx: number): boolean => {
        const start = Math.max(0, lineIdx - 10)
        const end = Math.min(lines.length, lineIdx + 11)
        for (let j = start; j < end; j++) {
          if (SAFETY_HELPERS.some((h) => lines[j].includes(h))) return true
        }
        return false
      }
      lines.forEach((line, i) => {
        for (const { pattern, description } of UNSAFE_PATTERNS) {
          pattern.lastIndex = 0
          if (pattern.test(line)) {
            if (isSafeNear(i)) continue
            violations.push({
              file: rel,
              line: i + 1,
              snippet: line.trim().slice(0, 200),
              kind: description,
            })
          }
        }
      })
    }

    if (violations.length > 0) {
      const formatted = violations
        .map(
          (v) =>
            `  ${v.file}:${v.line}\n    ${v.snippet}\n    → ${v.kind}`,
        )
        .join("\n\n")
      throw new Error(
        `\nFound ${violations.length} unsafe rebateValue access(es) outside the allowlist.\n\n${formatted}\n\nFix by routing through \`toDisplayRebateValue(rebateType, value)\` from \`@/lib/contracts/rebate-value-normalize\`. See \`docs/architecture/recurring-bug-patterns.md\` family 1.\n`,
      )
    }
    expect(violations).toEqual([])
  })
})
