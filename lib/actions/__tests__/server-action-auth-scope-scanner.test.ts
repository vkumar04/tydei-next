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
  "lib/actions/contracts/proposals.ts:74",
  "lib/actions/contracts/proposals.ts:98",
  "lib/actions/contracts/proposals.ts:135",
  "lib/actions/contracts/proposals.ts:146",
  "lib/actions/contracts/proposals.ts:180",
  "lib/actions/contracts/proposals.ts:193",
  "lib/actions/contracts/proposals.ts:227",
  "lib/actions/contracts/proposals.ts:243",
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

interface TieInLinkWriteHit {
  file: string
  line: number
  snippet: string
}

const TIE_IN_LINK_KEY = /(?:^|[\s{,.(])tieInCapitalContractId\s*(?:[:=](?!=)|[,}])/
const PENDING_TIE_IN_KEY = /(?:^|[\s{,(])tieInContractId\s*(?:[:=](?!=)|[,}])/
const CONTRACT_WRITE = /\b(?:prisma|tx)\.contract\.(?:create|createMany|update|updateMany|upsert)\s*\(/
const PENDING_WRITE = /\b(?:prisma|tx)\.pendingContract\.(?:create|createMany|update|updateMany|upsert)\s*\(/

function insideWhereOrSelect(lines: string[], idx: number): boolean {
  let depth = 0
  for (let i = idx; i >= Math.max(0, idx - 40); i--) {
    const text = i === idx ? lines[i].slice(0, lines[i].search(/tieIn/)) : lines[i]
    for (let j = text.length - 1; j >= 0; j--) {
      if (text[j] === "}") depth++
      else if (text[j] === "{") {
        if (depth === 0) {
          const before = text.slice(0, j)
          if (/\b(where|select|include|AND|OR|NOT)\s*:\s*\[?\s*$/.test(before)) return true
          if (/\b(data|create|update)\s*:\s*$/.test(before)) return false
        } else depth--
      }
    }
  }
  return false
}

function enclosingFunctionBody(lines: string[], lineIdx: number): string | null {
  let start = -1
  for (let i = lineIdx; i >= 0; i--) {
    if (/^\s*(export\s+)?async\s+function\b|^\s*(export\s+)?function\b/.test(lines[i])) {
      start = i
      break
    }
  }
  if (start < 0) return null
  let parens = 0
  let angles = 0
  let braces = 0
  let inBody = false
  for (let i = start; i < lines.length; i++) {
    for (const ch of lines[i]) {
      if (ch === "(") parens++
      else if (ch === ")") parens--
      else if (!inBody && ch === "<") angles++
      else if (!inBody && ch === ">" && angles > 0) angles--
      else if (ch === "{") {
        if (parens === 0 && angles === 0 && braces === 0) inBody = true
        braces++
      } else if (ch === "}") {
        braces--
        if (inBody && braces === 0) return lines.slice(start, i + 1).join("\n")
      }
    }
  }
  return lines.slice(start).join("\n")
}

function scanTieInLinkWrites(rel: string, text: string): TieInLinkWriteHit[] {
  const lines = text.split("\n")
  const hits: TieInLinkWriteHit[] = []
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    const contractKey = TIE_IN_LINK_KEY.test(line) && !/:\s*true\b/.test(line)
    const pendingKey = PENDING_TIE_IN_KEY.test(line) && !/:\s*true\b/.test(line)
    if (!contractKey && !pendingKey) continue
    if (/^\s*(export\s+)?(interface|type)\b/.test(line)) continue
    if (insideWhereOrSelect(lines, i)) continue
    const fn = enclosingFunctionBody(lines, i)
    if (!fn) continue
    if (contractKey && CONTRACT_WRITE.test(fn) && !/\bassertTieInCapitalLinkForFacility\s*\(/.test(fn)) {
      hits.push({ file: rel, line: i + 1, snippet: line.trim() })
    }
    if (pendingKey && PENDING_WRITE.test(fn) && !/\bresolveVendorTieInCapitalReference\s*\(/.test(fn)) {
      hits.push({ file: rel, line: i + 1, snippet: line.trim() })
    }
  }
  return hits
}

describe("tie-in capital link writes are checked", () => {
  it("every contract or submission write of the tie-in link validates the target first", async () => {
    const files: string[] = []
    await walk(path.join(REPO_ROOT, "lib"), files)
    await walk(path.join(REPO_ROOT, "app/api"), files)
    const hits: TieInLinkWriteHit[] = []
    for (const f of files) {
      const rel = path.relative(REPO_ROOT, f)
      if (rel.startsWith("lib/generated/")) continue
      hits.push(...scanTieInLinkWrites(rel, await fs.readFile(f, "utf8")))
    }
    expect(
      hits.map((h) => `${h.file}:${h.line} ${h.snippet}`),
      "Call assertTieInCapitalLinkForFacility before writing Contract.tieInCapitalContractId, and resolveVendorTieInCapitalReference before writing PendingContract.tieInContractId (lib/contracts/tie-in-capital-link.ts)",
    ).toEqual([])
  })

  it("flags an unchecked contract write and accepts a checked one", () => {
    const unchecked = [
      "async function make(data: Input) {",
      "  await prisma.contract.create({",
      "    data: { name: data.name, tieInCapitalContractId: data.tieInCapitalContractId },",
      "  })",
      "}",
    ].join("\n")
    expect(scanTieInLinkWrites("x.ts", unchecked)).toHaveLength(1)
    const checked = [
      "async function make(data: Input) {",
      "  const tieInCapitalContractId = await assertTieInCapitalLinkForFacility(prisma, args)",
      "  await prisma.contract.create({",
      "    data: { name: data.name, tieInCapitalContractId },",
      "  })",
      "}",
    ].join("\n")
    expect(scanTieInLinkWrites("x.ts", checked)).toEqual([])
    const assigned = [
      "async function edit(data: Input) {",
      "  updateData.tieInCapitalContractId = data.tieInCapitalContractId",
      "  await tx.contract.update({ where: { id }, data: updateData })",
      "}",
    ].join("\n")
    expect(scanTieInLinkWrites("x.ts", assigned)).toHaveLength(1)
    const typedSignature = [
      "async function make(",
      "  input: Input & { terms?: Term[] },",
      "): Promise<{ id: string }> {",
      "  return prisma.$transaction(async (tx) => {",
      "    return tx.contract.create({",
      "      data: {",
      "        tieInCapitalContractId: input.tieInCapitalContractId,",
      "      },",
      "    })",
      "  })",
      "}",
    ].join("\n")
    expect(scanTieInLinkWrites("x.ts", typedSignature)).toHaveLength(1)
  })

  it("ignores reads in where and select", () => {
    const reads = [
      "async function read(id: string) {",
      "  await prisma.contract.update({",
      "    where: {",
      "      tieInCapitalContractId: id,",
      "    },",
      "    data: { notes: null },",
      "  })",
      "  await prisma.contract.findMany({ select: { tieInCapitalContractId: true } })",
      "}",
    ].join("\n")
    expect(scanTieInLinkWrites("x.ts", reads)).toEqual([])
  })

  it("flags an unchecked submission write", () => {
    const unchecked = [
      "async function submit(data: Input) {",
      "  await prisma.pendingContract.create({",
      "    data: { ...(data.tieInContractId !== undefined && { tieInContractId: data.tieInContractId }) },",
      "  })",
      "}",
    ].join("\n")
    expect(scanTieInLinkWrites("x.ts", unchecked)).toHaveLength(1)
  })
})
