#!/usr/bin/env bun

import { spawnSync } from "node:child_process"
import { readFileSync, existsSync } from "node:fs"
import { join } from "node:path"

interface Rule {
  name: string
  patterns: RegExp[]
  allowed: string[]
  hint: string
}

const RULES: Rule[] = [
  {
    name: "rebates-collected",
    patterns: [
      /\.collectionDate\s*\?\s*[^:]+:\s*0/g,
      /\.collectionDate\s*!?=\s*null/g,
    ],
    allowed: ["lib/contracts/rebate-collected-filter.ts"],
    hint:
      "Use sumCollectedRebates from lib/contracts/rebate-collected-filter.ts.\n" +
      "  See AGENTS.md invariants table → Rebates Collected.",
  },
  {
    name: "rebates-earned-ytd",
    patterns: [
      /payPeriodEnd\s*>=\s*(?:new Date\([^)]*Jan|startOfYear|yearStart)/g,
    ],
    allowed: ["lib/contracts/rebate-earned-filter.ts"],
    hint:
      "Use sumEarnedRebatesYTD from lib/contracts/rebate-earned-filter.ts.\n" +
      "  See AGENTS.md invariants table → Rebates Earned (YTD).",
  },
  {
    name: "bundle-shortfalls",
    patterns: [
      /\.shortfalls\.map\(\s*\([^)]*\)\s*=>\s*[a-zA-Z_]+\.shortfall\)/g,
      /status\.allOrNothing\?\.shortfalls\.find/g,
    ],
    allowed: ["lib/contracts/bundle-shortfalls.ts"],
    hint:
      "Use deriveBundleShortfalls from lib/contracts/bundle-shortfalls.ts.\n" +
      "  Added 2026-04-23 to prevent synth vs dashboard drift.",
  },
  {
    name: "tier-rebate-units",
    patterns: [
      /rebateValue\s*\*\s*100\b/g,
      /Number\(\s*[a-zA-Z_]+\.rebateValue\s*\)\s*\*\s*100\b/g,
    ],
    allowed: [
      "lib/rebates/calculate.ts",
      "lib/contracts/tier-rebate-label.ts",
      "lib/contracts/rebate-value-normalize.ts",
    ],
    hint:
      "ContractTier.rebateValue is stored as a fraction. Scaling to\n" +
      "  integer percent lives in computeRebateFromPrismaTiers +\n" +
      "  formatTierRebateLabel — don't hand-roll * 100 elsewhere.",
  },
]

interface Violation {
  rule: string
  file: string
  line: number
  excerpt: string
  hint: string
}

function ripgrep(pattern: string): string[] {
  const rg = spawnSync(
    "rg",
    [
      "--no-heading",
      "--line-number",
      "--color=never",
      "--type",
      "ts",
      "--glob",
      "!node_modules",
      "--glob",
      "!.next",
      "--glob",
      "!.claude",
      "--glob",
      "!.worktrees",
      "--glob",
      "!dist",
      "--pcre2",
      pattern,
      ".",
    ],
    { encoding: "utf8" },
  )
  if (rg.status === 0 && rg.stdout) return rg.stdout.split("\n").filter(Boolean)
  if (rg.status === 1) return []
  const git = spawnSync(
    "git",
    ["grep", "-nP", pattern, "--", "*.ts", "*.tsx"],
    { encoding: "utf8" },
  )
  return git.stdout.split("\n").filter(Boolean)
}

function check(): Violation[] {
  const violations: Violation[] = []
  for (const rule of RULES) {
    for (const pat of rule.patterns) {
      const lines = ripgrep(pat.source)
      for (const line of lines) {
        const m = line.match(/^([^:]+):(\d+):(.+)$/)
        if (!m) continue
        const [, file, lineNo, excerpt] = m
        if (rule.allowed.some((a) => file === a || file.endsWith("/" + a))) {
          continue
        }
        if (file.includes("__tests__/") || file.endsWith(".test.ts")) continue
        if (file.endsWith("scripts/check-invariants.ts")) continue
        violations.push({
          rule: rule.name,
          file,
          line: Number(lineNo),
          excerpt: excerpt.trim(),
          hint: rule.hint,
        })
      }
    }
  }
  return violations
}

const violations = check()
if (violations.length === 0) {
  console.log("invariants OK — no ad-hoc reducers detected")
  process.exit(0)
}
console.error(`\n✗ ${violations.length} invariant violation(s):\n`)
const byRule = new Map<string, Violation[]>()
for (const v of violations) {
  const bucket = byRule.get(v.rule)
  if (bucket) bucket.push(v)
  else byRule.set(v.rule, [v])
}
for (const [rule, rows] of byRule) {
  console.error(`[${rule}] ${rows.length} match(es)`)
  console.error(`  ${rows[0].hint}`)
  for (const r of rows) {
    console.error(`  ${r.file}:${r.line}  ${r.excerpt}`)
  }
  console.error("")
}
process.exit(1)

void readFileSync
void existsSync
void join
