import { describe, it, expect } from "vitest"
import { execFileSync } from "node:child_process"
import { existsSync, readFileSync } from "node:fs"
import path from "node:path"

const REPO_ROOT = path.resolve(__dirname, "../../..")
const SCANNED_DIRS = ["app/", "components/", "lib/", "hooks/", "emails/"]

const ALLOWED: ReadonlyArray<{ file: string; line: RegExp; reason: string }> = [
  {
    file: "lib/contracts/lifecycle-status.ts",
    line: /^export const (CONTRACT_EXPIRING_WINDOW_DAYS = 90|EXPIRING_SEVERITY_HIGH_DAYS = 14|EXPIRING_SEVERITY_MEDIUM_DAYS = 30|CONTRACTS_HERO_EXPIRING_WINDOW_DAYS = 30|COMPARE_EXPIRING_SOON_WINDOW_DAYS = 180)$/,
    reason: "the one file that defines each surface's window (pre-Dec-1 per-surface rule: lifecycle 90, contracts hero 30, compare 180) and the severity ladder",
  },
  {
    file: "components/facility/renewals/renewals-hero.tsx",
    line: /expiring in 30d|label="Expiring in (30|60|90) Days"/,
    reason: "a finer bucket inside the window that names its number",
  },
  {
    file: "components/vendor/renewals/vendor-renewals-hero.tsx",
    line: /expiring in 30d|label="Expiring in (30|60|90) Days"/,
    reason: "a finer bucket inside the window that names its number",
  },
  {
    file: "components/admin/admin-dashboard-client.tsx",
    line: /"Contracts expiring in 30 days"/,
    reason: "a finer bucket inside the window that names its number",
  },
  {
    file: "components/vendor/ai-agent-client.tsx",
    line: /expiring in the next 90 days\?/,
    reason: "a suggested chat question that names the 90-day window",
  },
]

const TEST_FILE = /(__tests__\/|\.test\.|\.spec\.)/
const LITERAL_WINDOW_SHAPES: readonly RegExp[] = [
  /(?:<=?|>=?)\s*\d{2,4}(?![\w.])/,
  /expiring\w*\s*=\s*\d{2,4}(?![\w.])/i,
  /(?<![\w.$-])\d{2,4}\s*(?:days?|d)\b/i,
]

function candidateFiles(): string[] {
  const out = execFileSync(
    "git",
    ["ls-files", "--cached", "--others", "--exclude-standard"],
    { cwd: REPO_ROOT, encoding: "utf8" },
  )
  return out
    .split("\n")
    .filter(
      (rel) =>
        rel !== "" &&
        /\.(ts|tsx)$/.test(rel) &&
        SCANNED_DIRS.some((d) => rel.startsWith(d)) &&
        !rel.startsWith("lib/generated/") &&
        !TEST_FILE.test(rel) &&
        existsSync(path.join(REPO_ROOT, rel)),
    )
}

export function literalDayWindowsBesideExpiring(text: string): Array<{ line: number; text: string }> {
  const hits: Array<{ line: number; text: string }> = []
  text.split("\n").forEach((raw, i) => {
    if (!/expiring/i.test(raw)) return
    if (LITERAL_WINDOW_SHAPES.some((re) => re.test(raw))) hits.push({ line: i + 1, text: raw.trim() })
  })
  return hits
}

describe("no literal day window beside the word 'expiring' outside lifecycle-status.ts", () => {
  it("catches the shapes that drifted before", () => {
    const samples = [
      "const EXPIRING_SOON_WINDOW_DAYS = 30",
      "  expiringSoonWindowDays = 30,",
      "  const expiringSoon = daysRemaining > 0 && daysRemaining < 180",
      "              {expiringSoon} expiring in 30 days",
      '          title="No contracts expiring in the next 365 days"',
    ]
    expect(samples.map((s) => literalDayWindowsBesideExpiring(s).length)).toEqual(samples.map(() => 1))
    expect(literalDayWindowsBesideExpiring("isExpiringWithin(row, CONTRACT_EXPIRING_WINDOW_DAYS, now)")).toEqual([])
    expect(literalDayWindowsBesideExpiring("expiring30: number")).toEqual([])
    expect(literalDayWindowsBesideExpiring('status: { in: ["active", "expiring"] },')).toEqual([])
    expect(literalDayWindowsBesideExpiring('expiring_contract: "text-yellow-600 bg-yellow-50",')).toEqual([])
    expect(literalDayWindowsBesideExpiring("  expiring_contract: 20,")).toEqual([])
  })

  it("every expiring threshold reads a window constant from lifecycle-status.ts", () => {
    const offenders: string[] = []
    const usedAllowances = new Set<number>()
    const files = candidateFiles()
    expect(files.length).toBeGreaterThan(500)
    for (const rel of files) {
      const text = readFileSync(path.join(REPO_ROOT, rel), "utf8")
      for (const hit of literalDayWindowsBesideExpiring(text)) {
        const idx = ALLOWED.findIndex((a) => a.file === rel && a.line.test(hit.text))
        if (idx >= 0) {
          usedAllowances.add(idx)
          continue
        }
        offenders.push(`${rel}:${hit.line}  ${hit.text}`)
      }
    }
    expect(offenders).toEqual([])
    const stale = ALLOWED.filter((_, i) => !usedAllowances.has(i)).map((a) => `${a.file} ${a.line}`)
    expect(stale).toEqual([])
  })
})
