import { describe, it, expect } from "vitest"
import { promises as fs } from "fs"
import path from "path"

const REPO_ROOT = path.resolve(__dirname, "../../..")

interface RawIdHit {
  file: string
  line: number
  snippet: string
  reason: string
}

const RISKY_OPS = [
  "findUnique",
  "findUniqueOrThrow",
  "update",
  "delete",
  "findFirst",
  "findFirstOrThrow",
  "upsert",
  "updateMany",
  "deleteMany",
] as const

const SCAN_DIRS = ["lib/actions"]

const FILE_ALLOWLIST = new Set<string>([
  "lib/actions/notifications/in-app.ts",
  "lib/actions/notifications.ts",
  "lib/audit.ts",
])

const SAFE_RAW_ID_PATTERNS: RegExp[] = [
  /where:\s*\{\s*id:\s*(session|user|vendor|facility|member)\.[a-zA-Z]+/,
  /where:\s*\{\s*id[^}]*,\s*(facilityId|vendorId|userId|organizationId)/,
]

async function walk(dir: string, out: string[]): Promise<void> {
  const entries = await fs.readdir(dir, { withFileTypes: true })
  for (const e of entries) {
    const full = path.join(dir, e.name)
    if (e.isDirectory()) {
      if (e.name === "__tests__") continue
      await walk(full, out)
    } else if (
      e.isFile() &&
      (e.name.endsWith(".ts") || e.name.endsWith(".tsx"))
    ) {
      out.push(full)
    }
  }
}

function findEnclosingFunction(
  lines: string[],
  lineIdx: number,
): string | null {
  let start = -1
  for (let i = lineIdx; i >= 0; i--) {
    if (/^\s*(export\s+)?async\s+function\b|^\s*function\b/.test(lines[i])) {
      start = i
      break
    }
  }
  if (start < 0) return null
  let depth = 0
  let seenOpen = false
  for (let i = start; i < lines.length; i++) {
    for (const ch of lines[i]) {
      if (ch === "{") {
        depth++
        seenOpen = true
      } else if (ch === "}") {
        depth--
        if (seenOpen && depth === 0) {
          return lines.slice(start, i + 1).join("\n")
        }
      }
    }
  }
  return lines.slice(start).join("\n")
}

async function scanFile(
  absPath: string,
  opts: { requireUseServer: boolean } = { requireUseServer: true },
): Promise<RawIdHit[]> {
  const rel = path.relative(REPO_ROOT, absPath)
  if (FILE_ALLOWLIST.has(rel)) return []

  const text = await fs.readFile(absPath, "utf8")
  if (opts.requireUseServer && !/^['"]use server['"]/m.test(text)) return []

  const lines = text.split("\n")
  const hits: RawIdHit[] = []

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]

    const above = lines.slice(Math.max(0, i - 3), i).join("\n")
    if (/auth-scope-scanner-skip:/.test(above)) continue

    const opMatch = line.match(
      /\b(?:prisma|tx)\.([a-zA-Z]+)\.(findUnique|findUniqueOrThrow|update|delete|findFirst|findFirstOrThrow|upsert|updateMany|deleteMany)\b/,
    )
    if (!opMatch) continue
    const op = opMatch[2] as (typeof RISKY_OPS)[number]
    if (!RISKY_OPS.includes(op)) continue

    const rawWindow = lines.slice(i, Math.min(i + 8, lines.length)).join("\n")
    const firstOp = rawWindow.search(/\b(?:prisma|tx)\.[a-zA-Z]+\.\w+\s*\(/)
    const nextOp = rawWindow.slice(firstOp + 1).search(/\b(?:prisma|tx)\.[a-zA-Z]+\.\w+\s*\(/)
    const window = nextOp < 0 ? rawWindow : rawWindow.slice(0, firstOp + 1 + nextOp)

    if (!/where:\s*\{[^}]*\bid\b/.test(window)) continue

    if (
      /contractOwnershipWhere|contractsOwnedByFacility|facilityScopeClause/.test(
        window,
      )
    ) {
      continue
    }

    const w = balancedWhere(window)
    if (w) {
      if (/(facilityId|vendorId|userId|organizationId|contractId)\b/.test(w)) {
        continue
      }
    }

    if (SAFE_RAW_ID_PATTERNS.some((re) => re.test(window))) continue

    const fn = findEnclosingFunction(lines, i)
    if (fn) {
      if (/\brequireAdmin\s*\(/.test(fn)) continue

      const upstream = fn.split(line)[0]
      if (
        /contractOwnershipWhere|contractsOwnedByFacility|facilityScopeClause/.test(
          upstream,
        )
      ) {
        continue
      }
      if (
        /findFirstOrThrow\s*\(\s*\{\s*where:\s*\{[^}]*(facilityId|vendorId|organizationId)/.test(
          upstream,
        )
      ) {
        continue
      }
      if (
        /\bassertCaller(IsMember|CanManage|OnConnection)\s*\(|\bassertKeyVisibleToUser\s*\(/.test(
          upstream,
        )
      ) {
        continue
      }
    }

    hits.push({
      file: rel,
      line: i + 1,
      snippet: line.trim(),
      reason: `prisma.${opMatch[1]}.${op}({where:{id}}) without tenant scope or canonical helper`,
    })
  }

  return hits
}

function balancedWhere(window: string): string | null {
  const start = window.search(/where:\s*\{/)
  if (start < 0) return null
  const open = window.indexOf("{", start)
  let depth = 0
  for (let i = open; i < window.length; i++) {
    if (window[i] === "{") depth++
    else if (window[i] === "}" && --depth === 0) return window.slice(start, i + 1)
  }
  return window.slice(start)
}

const BASELINE_HITS = new Set<string>([
  "lib/actions/ai/document-index.ts:34",
  "lib/actions/ai/document-index.ts:57",
  "lib/actions/ai/document-index.ts:78",
  "lib/actions/bundles.ts:266",
  "lib/actions/bundles.ts:309",
  "lib/actions/categories.ts:108",
  "lib/actions/change-proposals.ts:147",
  "lib/actions/contracts/proposals.ts:74",
  "lib/actions/contracts/proposals.ts:98",
  "lib/actions/contracts/proposals.ts:135",
  "lib/actions/contracts/proposals.ts:146",
  "lib/actions/contracts/proposals.ts:180",
  "lib/actions/contracts/proposals.ts:193",
  "lib/actions/contracts/proposals.ts:227",
  "lib/actions/contracts/proposals.ts:243",
  "lib/actions/invoices/dispute.ts:35",
  "lib/actions/invoices/dispute.ts:90",
  "lib/actions/renewals/proposals.ts:177",
  "lib/actions/reports/schedule.ts:182",
  "lib/actions/reports/schedule.ts:214",
  "lib/actions/reports/schedule.ts:229",
])

describe("server-action auth-scope scanner (Charles audit suggestion #1)", () => {
  it("no NEW unscoped raw-id prisma ops in \"use server\" files (baseline regression catcher)", async () => {
    const files: string[] = []
    for (const d of SCAN_DIRS) {
      await walk(path.join(REPO_ROOT, d), files)
    }
    const apiFiles: string[] = []
    await walk(path.join(REPO_ROOT, "app/api"), apiFiles)

    const allHits: RawIdHit[] = []
    for (const f of files) {
      allHits.push(...(await scanFile(f, { requireUseServer: true })))
    }
    for (const f of apiFiles) {
      allHits.push(...(await scanFile(f, { requireUseServer: false })))
    }

    const newHits = allHits.filter(
      (h) => !BASELINE_HITS.has(`${h.file}:${h.line}`),
    )

    if (newHits.length > 0) {
      const lines = newHits.map(
        (h) => `  ${h.file}:${h.line}\n    → ${h.snippet}\n    reason: ${h.reason}`,
      )
      const header = `Found ${newHits.length} NEW unscoped raw-id prisma op(s) in "use server" files.

This is the cross-tenant pattern that produced 17 BLOCKERs in
the 2026-04 audit. Each finding is one of:
  - Wrap the where clause: { id, facilityId: facility.id } (or
    vendorId / organizationId / userId), OR
  - Use the canonical contractOwnershipWhere() helper, OR
  - Add a comment on the line above (must include the literal
    string "auth-scope-scanner-skip:") explaining why this lookup
    is safe — typically a post-authorized re-read after a gated
    mutation.

If a finding is intentionally a post-fetch equality check (the
pattern in lib/actions/contracts/proposals.ts), add the file:line
to BASELINE_HITS in this test file with a one-line reason.

If you're rolling new server actions, see AGENTS.md "Canonical
reducers" section + lib/actions/contracts-auth.ts helpers.

New findings:
${lines.join("\n\n")}`
      throw new Error(header)
    }

    const staleBaseline = [...BASELINE_HITS].filter(
      (k) =>
        !allHits.some((h) => `${h.file}:${h.line}` === k),
    )
    if (staleBaseline.length > 0) {
      throw new Error(
        `BASELINE_HITS contains ${staleBaseline.length} entries that no longer match a real finding (file:line drifted or fix shipped). Remove them:\n${staleBaseline.map((s) => `  ${s}`).join("\n")}`,
      )
    }

    expect(newHits).toEqual([])
  })
})
