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

type TieInLinkKind = "contract" | "pending"

const TIE_IN_FIELD: Record<TieInLinkKind, string> = {
  contract: "tieInCapitalContractId",
  pending: "tieInContractId",
}
const TIE_IN_CHECK: Record<TieInLinkKind, RegExp> = {
  contract: /\bassertTieInCapitalLinkForFacility\s*\(/,
  pending: /\bresolveVendorTieInCapitalReference\s*\(/,
}
const TIE_IN_WRITE: Record<TieInLinkKind, RegExp> = {
  contract: /\.\s*contract\s*\.\s*(?:create|createMany|createManyAndReturn|update|updateMany|updateManyAndReturn|upsert)\s*\(/,
  pending: /\.\s*pendingContract\s*\.\s*(?:create|createMany|createManyAndReturn|update|updateMany|updateManyAndReturn|upsert)\s*\(/,
}
const TIE_IN_TABLE: Record<TieInLinkKind, string> = {
  contract: "contract",
  pending: "pending_contract",
}

function tieInKeyPattern(field: string): RegExp {
  return new RegExp(
    [
      `(?:^|[\\s{,(])${field}\\s*(?:[:=](?!=)|[,}])`,
      `\\.${field}\\s*=(?![=>])`,
      `\\[\\s*["'\`]${field}["'\`]\\s*\\]\\s*(?:[:=](?!=))`,
      `["'\`]${field}["'\`]\\s*:`,
    ].join("|"),
  )
}

function tieInClearsOnly(line: string, field: string): boolean {
  return new RegExp(`${field}["'\`]?\\s*\\]?\\s*[:=]\\s*null\\s*(?:[,})\\];]|$)`).test(line)
}

function lineDepthDelta(line: string): number {
  let depth = 0
  let quote: string | null = null
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (quote) {
      if (ch === "\\") i++
      else if (ch === quote) quote = null
      continue
    }
    if (ch === '"' || ch === "'") quote = ch
    else if (ch === "{" || ch === "(" || ch === "[") depth++
    else if (ch === "}" || ch === ")" || ch === "]") depth--
  }
  return depth
}

const INDENTED_FUNCTION_DECLARATION = /^\s+(?:export\s+)?(?:default\s+)?(?:async\s+)?function\b/

function takeTopLevelValue(rest: string): string {
  let depth = 0
  let quote: string | null = null
  for (let i = 0; i < rest.length; i++) {
    const ch = rest[i]
    if (quote) {
      if (ch === "\\") i++
      else if (ch === quote) quote = null
      continue
    }
    if (ch === '"' || ch === "'" || ch === "`") quote = ch
    else if (ch === "{" || ch === "(" || ch === "[") depth++
    else if (ch === "}" || ch === ")" || ch === "]") {
      if (depth === 0) return rest.slice(0, i).trim()
      depth--
    } else if (ch === "," && depth === 0) return rest.slice(0, i).trim()
  }
  return rest.trim()
}

function normalizeTieInValue(value: string): string {
  return value.replace(/\s*(?:\?\?|\|\|)\s*null$/, "").replace(/\s+/g, " ").trim()
}

function tieInWrittenValues(line: string, field: string): string[] {
  if (new RegExp(`^\\s*(?:const|let|var)\\s+${field}\\b`).test(line)) return []
  const quoted = `["'\`]${field}["'\`]`
  const values: string[] = []
  const colon = new RegExp(`(?:(?<![\\w$.'"\`])${field}|${quoted}|\\[\\s*${quoted}\\s*\\])\\s*:(?!:)`, "g")
  const assign = new RegExp(`(?:\\.${field}|\\[\\s*${quoted}\\s*\\])\\s*=(?![=>])`, "g")
  const shorthand = new RegExp(`(?<![\\w$.'"\`\\[])${field}(?=\\s*[,}])`, "g")
  for (const re of [colon, assign]) {
    for (const m of line.matchAll(re)) {
      values.push(normalizeTieInValue(takeTopLevelValue(line.slice((m.index ?? 0) + m[0].length))))
    }
  }
  values.push(...Array.from(line.matchAll(shorthand), () => field))
  return values
}

const TIE_IN_CONTINUATION_START = /^\s*(?:\?\?|\?|:|&&|\|\|)/
const TIE_IN_CONTINUATION_END = /(?:=|\?\?|\?|:|&&|\|\||\()\s*$/
const TIE_IN_ASSIGNMENT = /^\s*(?:(?:const|let|var)\s+)?([A-Za-z_$][\w$]*)\s*(?::[^=]+)?=(?![=>])/

function tieInTrustedValues(stmt: TopLevelStatement, kind: TieInLinkKind): Set<string> {
  const trusted = new Set<string>(["null"])
  const check = new RegExp(TIE_IN_CHECK[kind].source, "g")
  for (const m of stmt.text.matchAll(check)) {
    const before = stmt.text.slice(0, m.index ?? 0).split("\n")
    for (let i = before.length - 1; i >= 0; i--) {
      const assigned = TIE_IN_ASSIGNMENT.exec(before[i])
      if (assigned) {
        trusted.add(assigned[1])
        break
      }
      const continues =
        TIE_IN_CONTINUATION_START.test(before[i]) ||
        (i > 0 && TIE_IN_CONTINUATION_END.test(before[i - 1]))
      if (!continues) break
    }
    if (kind === "contract") {
      const call = stmt.text.slice(m.index ?? 0)
      const target = /\btargetContractId\s*(?::\s*([^,}\n]+)|(?=\s*[,}]))/.exec(call)
      if (target) trusted.add(normalizeTieInValue(target[1] ?? "targetContractId"))
    }
  }
  return trusted
}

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

interface TopLevelStatement {
  name: string | null
  start: number
  lines: string[]
  text: string
}

function topLevelStatements(lines: string[]): TopLevelStatement[] {
  const out: TopLevelStatement[] = []
  let current: TopLevelStatement | null = null
  let depth = 0
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (/^[A-Za-z_$@]/.test(line)) depth = 0
    if (/^[A-Za-z_$@]/.test(line) || (depth === 0 && INDENTED_FUNCTION_DECLARATION.test(line))) {
      const named =
        /^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)/.exec(line) ??
        /^(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)/.exec(line)
      current = { name: named?.[1] ?? null, start: i, lines: [], text: "" }
      out.push(current)
    }
    if (current) current.lines.push(line)
    depth = Math.max(0, depth + lineDepthDelta(line))
  }
  for (const s of out) s.text = s.lines.join("\n")
  return out
}

function rawSqlTieInWrites(stmt: TopLevelStatement, kind: TieInLinkKind): number[] {
  const field = TIE_IN_FIELD[kind]
  const table = TIE_IN_TABLE[kind]
  const hits: number[] = []
  const lineAt = (offset: number) => stmt.start + stmt.text.slice(0, offset).split("\n").length - 1
  const update = new RegExp(`UPDATE\\s+(?:"?\\w+"?\\.)?"?${table}"?\\s+(?:AS\\s+\\w+\\s+|\\w+\\s+)?SET\\b([\\s\\S]*?)(?:\\bWHERE\\b|\\bRETURNING\\b|\`)`, "gi")
  for (const m of stmt.text.matchAll(update)) {
    const set = m[1] ?? ""
    const col = new RegExp(`"?${field}"?\\s*=\\s*(?!NULL\\b)\\S`, "i").exec(set)
    if (col) hits.push(lineAt((m.index ?? 0) + m[0].indexOf(set) + col.index))
  }
  const insert = new RegExp(`INSERT\\s+INTO\\s+(?:"?\\w+"?\\.)?"?${table}"?\\s*\\(([^)]*)\\)`, "gi")
  for (const m of stmt.text.matchAll(insert)) {
    if (new RegExp(`"?${field}"?`).test(m[1] ?? "")) hits.push(lineAt(m.index ?? 0))
  }
  return hits
}

function scanTieInLinkWrites(rel: string, text: string): TieInLinkWriteHit[] {
  const lines = text.split("\n")
  const statements = topLevelStatements(lines)
  const hits: TieInLinkWriteHit[] = []
  const hit = (line: number) => hits.push({ file: rel, line: line + 1, snippet: lines[line].trim() })
  for (const kind of ["contract", "pending"] as const) {
    const field = TIE_IN_FIELD[kind]
    const key = tieInKeyPattern(field)
    const check = TIE_IN_CHECK[kind]
    const write = TIE_IN_WRITE[kind]
    const builders = new Set<string>()
    for (const stmt of statements) {
      const keyLines: number[] = []
      stmt.lines.forEach((line, offset) => {
        const i = stmt.start + offset
        if (!key.test(line) || /:\s*true\b/.test(line)) return
        if (/^\s*(export\s+)?(interface|type)\b/.test(line)) return
        if (tieInClearsOnly(line, field)) return
        if (insideWhereOrSelect(lines, i)) return
        keyLines.push(i)
      })
      const checked = check.test(stmt.text)
      if (checked) {
        const trusted = tieInTrustedValues(stmt, kind)
        for (const i of keyLines) {
          if (tieInWrittenValues(lines[i], field).some((v) => !trusted.has(v))) hit(i)
        }
        continue
      }
      for (const i of rawSqlTieInWrites(stmt, kind)) hit(i)
      if (keyLines.length === 0) continue
      if (write.test(stmt.text)) for (const i of keyLines) hit(i)
      else if (stmt.name) builders.add(stmt.name)
    }
    if (builders.size === 0) continue
    for (const stmt of statements) {
      if (!write.test(stmt.text) || check.test(stmt.text)) continue
      stmt.lines.forEach((line, offset) => {
        for (const name of builders) {
          if (name !== stmt.name && new RegExp(`(?:^|[^\\w$.]|\\.{3})${name}\\s*\\(`).test(line)) {
            hit(stmt.start + offset)
            return
          }
        }
      })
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

  it("ignores reads in where and select, and a write that only clears the link", () => {
    const reads = [
      "async function read(id: string) {",
      "  await prisma.contract.update({",
      "    where: {",
      "      tieInCapitalContractId: id,",
      "    },",
      "    data: { notes: null },",
      "  })",
      "  await prisma.contract.findMany({ select: { tieInCapitalContractId: true } })",
      "  await tx.contract.updateMany({",
      "    where: { tieInCapitalContractId: id },",
      "    data: { tieInCapitalContractId: null },",
      "  })",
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

  it("flags a write through a client of any name", () => {
    for (const client of ["db", "trx", "client", "this.db"]) {
      const src = [
        "async function edit(data: Input) {",
        `  await ${client}.contract.update({ where: { id }, data: { tieInCapitalContractId: data.link } })`,
        "}",
      ].join("\n")
      expect(scanTieInLinkWrites("x.ts", src).map(() => client)).toEqual([client])
    }
    const multiline = [
      "async function edit(data: Input) {",
      "  await db.contract",
      "    .update({ where: { id }, data: { tieInCapitalContractId: data.link } })",
      "}",
    ].join("\n")
    expect(scanTieInLinkWrites("x.ts", multiline)).toHaveLength(1)
  })

  it("flags a write inside an exported arrow-function const or a wrapped one", () => {
    const arrow = [
      "export const edit = async (data: Input) => {",
      "  await prisma.contract.update({ where: { id }, data: { tieInCapitalContractId: data.link } })",
      "}",
    ].join("\n")
    expect(scanTieInLinkWrites("x.ts", arrow)).toHaveLength(1)
    const wrapped = [
      "export const edit = withAudit(async (data: Input) => {",
      "  await prisma.$transaction(async (tx) => {",
      "    await tx.contract.update({",
      "      where: { id },",
      "      data: { tieInCapitalContractId: data.link },",
      "    })",
      "  })",
      "})",
    ].join("\n")
    expect(scanTieInLinkWrites("x.ts", wrapped)).toHaveLength(1)
    const checkedArrow = [
      "export const edit = async (data: Input) => {",
      "  const link = await assertTieInCapitalLinkForFacility(prisma, args)",
      "  await prisma.contract.update({ where: { id }, data: { tieInCapitalContractId: link } })",
      "}",
    ].join("\n")
    expect(scanTieInLinkWrites("x.ts", checkedArrow)).toEqual([])
  })

  it("flags bracket and quoted keys", () => {
    const bracket = [
      "async function edit(data: Input) {",
      '  updateData["tieInCapitalContractId"] = data.link',
      "  await prisma.contract.update({ where: { id }, data: updateData })",
      "}",
    ].join("\n")
    expect(scanTieInLinkWrites("x.ts", bracket)).toHaveLength(1)
    const computed = [
      "async function edit(data: Input) {",
      "  await prisma.contract.update({ where: { id }, data: { ['tieInCapitalContractId']: data.link } })",
      "}",
    ].join("\n")
    expect(scanTieInLinkWrites("x.ts", computed)).toHaveLength(1)
    const quoted = [
      "async function edit(data: Input) {",
      '  await prisma.pendingContract.update({ where: { id }, data: { "tieInContractId": data.ref } })',
      "}",
    ].join("\n")
    expect(scanTieInLinkWrites("x.ts", quoted)).toHaveLength(1)
  })

  it("flags raw SQL that sets or inserts the link, and ignores a clear or a read", () => {
    const update = [
      "async function relink(id: string, target: string) {",
      "  await prisma.$executeRaw`",
      '    UPDATE "contract"',
      '    SET "name" = ${name},',
      '        "tieInCapitalContractId" = ${target}',
      '    WHERE "id" = ${id}',
      "  `",
      "}",
    ].join("\n")
    expect(scanTieInLinkWrites("x.ts", update)).toEqual([
      { file: "x.ts", line: 5, snippet: '"tieInCapitalContractId" = ${target}' },
    ])
    const insert = [
      "async function copy(row: Row) {",
      '  await tx.$executeRaw`INSERT INTO pending_contract ("id", "tieInContractId") VALUES (${row.id}, ${row.ref})`',
      "}",
    ].join("\n")
    expect(scanTieInLinkWrites("x.ts", insert)).toHaveLength(1)
    const safe = [
      "async function unlink(id: string) {",
      '  await prisma.$executeRaw`UPDATE contract SET "tieInCapitalContractId" = NULL WHERE "tieInCapitalContractId" = ${id}`',
      '  await prisma.$queryRaw`SELECT id FROM contract WHERE "tieInCapitalContractId" = ${id}`',
      "}",
    ].join("\n")
    expect(scanTieInLinkWrites("x.ts", safe)).toEqual([])
  })

  it("flags a contract write whose data comes from a same-file helper that sets the link", () => {
    const helper = [
      "function linkPatch(data: Input) {",
      "  return { name: data.name, tieInCapitalContractId: data.link }",
      "}",
      "",
      "export async function edit(id: string, data: Input) {",
      "  await prisma.contract.update({ where: { id }, data: linkPatch(data) })",
      "}",
    ].join("\n")
    expect(scanTieInLinkWrites("x.ts", helper)).toEqual([
      { file: "x.ts", line: 6, snippet: "await prisma.contract.update({ where: { id }, data: linkPatch(data) })" },
    ])
    const checkedCaller = [
      "const linkPatch = (data: Input) => ({ tieInCapitalContractId: data.link })",
      "",
      "export async function edit(id: string, data: Input) {",
      "  await assertTieInCapitalLinkForFacility(prisma, args)",
      "  await prisma.contract.update({ where: { id }, data: linkPatch(data) })",
      "}",
    ].join("\n")
    expect(scanTieInLinkWrites("x.ts", checkedCaller)).toEqual([])
  })

  it("flags the AndReturn bulk writes", () => {
    for (const op of ["updateManyAndReturn", "createManyAndReturn"]) {
      const src = [
        "async function bulk(data: Input) {",
        `  await tx.contract.${op}({ where: { id }, data: { tieInCapitalContractId: data.link } })`,
        "}",
      ].join("\n")
      expect(scanTieInLinkWrites("x.ts", src).map(() => op)).toEqual([op])
    }
  })

  it("flags a same-file helper patch spread into the data", () => {
    const spread = [
      "function linkPatch(data: Input) {",
      "  return { tieInCapitalContractId: data.link }",
      "}",
      "",
      "export async function edit(id: string, data: Input) {",
      "  await prisma.contract.update({ where: { id }, data: { name: data.name, ...linkPatch(data) } })",
      "}",
    ].join("\n")
    expect(scanTieInLinkWrites("x.ts", spread).map((h) => h.line)).toEqual([6])
  })

  it("does not count a null that is coalesced into another value as a clear", () => {
    for (const op of ["??", "||"]) {
      const src = [
        "async function edit(data: Input) {",
        `  await prisma.contract.update({ where: { id }, data: { tieInCapitalContractId: null ${op} data.link } })`,
        "}",
      ].join("\n")
      expect(scanTieInLinkWrites("x.ts", src)).toHaveLength(1)
    }
    const clear = [
      "async function unlink(id: string) {",
      "  await prisma.contract.update({ where: { id }, data: { tieInCapitalContractId: null } })",
      "  updateData.tieInCapitalContractId = null",
      "}",
    ].join("\n")
    expect(scanTieInLinkWrites("x.ts", clear)).toEqual([])
  })

  it("flags raw SQL on a schema-qualified table", () => {
    for (const table of ["public.contract", '"public"."contract"', 'public."contract"']) {
      const src = [
        "async function relink(id: string, target: string) {",
        `  await prisma.$executeRaw\`UPDATE ${table} SET "tieInCapitalContractId" = \${target} WHERE "id" = \${id}\``,
        "}",
      ].join("\n")
      expect(scanTieInLinkWrites("x.ts", src).map(() => table)).toEqual([table])
    }
    const insert = [
      "async function copy(row: Row) {",
      '  await tx.$executeRaw`INSERT INTO public.pending_contract ("id", "tieInContractId") VALUES (${row.id}, ${row.ref})`',
      "}",
    ].join("\n")
    expect(scanTieInLinkWrites("x.ts", insert)).toHaveLength(1)
    const otherTable = [
      "async function touch(id: string, target: string) {",
      '  await prisma.$executeRaw`UPDATE public.contract_pricing SET "tieInCapitalContractId" = ${target} WHERE "id" = ${id}`',
      "}",
    ].join("\n")
    expect(scanTieInLinkWrites("x.ts", otherTable)).toEqual([])
  })

  it("keeps an indented function declaration apart from the checked function above it", () => {
    const indented = [
      "export async function checkedEdit(data: Input) {",
      "  const link = await assertTieInCapitalLinkForFacility(prisma, args)",
      "  await prisma.contract.update({ where: { id }, data: { tieInCapitalContractId: link } })",
      "}",
      "  async function uncheckedEdit(data: Input) {",
      "    await prisma.contract.update({ where: { id }, data: { tieInCapitalContractId: data.link } })",
      "  }",
    ].join("\n")
    expect(scanTieInLinkWrites("x.ts", indented).map((h) => h.line)).toEqual([6])
    const nested = [
      "export async function edit(data: Input) {",
      "  const link = await assertTieInCapitalLinkForFacility(prisma, args)",
      "  async function write() {",
      "    await prisma.contract.update({ where: { id }, data: { tieInCapitalContractId: link } })",
      "  }",
      "  await write()",
      "}",
    ].join("\n")
    expect(scanTieInLinkWrites("x.ts", nested)).toEqual([])
  })

  it("flags a write of a value other than the one the check returned or was given", () => {
    const other = [
      "async function edit(data: Input) {",
      "  const link = await assertTieInCapitalLinkForFacility(prisma, { targetContractId: data.a, facilityId, vendorId })",
      "  await prisma.contract.update({ where: { id }, data: { tieInCapitalContractId: data.b } })",
      "}",
    ].join("\n")
    expect(scanTieInLinkWrites("x.ts", other).map((h) => h.line)).toEqual([3])
    const assigned = [
      "async function edit(data: Input) {",
      "  await assertTieInCapitalLinkForFacility(prisma, { targetContractId: data.a, facilityId, vendorId })",
      "  updateData.tieInCapitalContractId = data.b",
      "  await tx.contract.update({ where: { id }, data: updateData })",
      "}",
    ].join("\n")
    expect(scanTieInLinkWrites("x.ts", assigned).map((h) => h.line)).toEqual([3])
    const pending = [
      "async function submit(data: Input) {",
      "  const ref = await resolveVendorTieInCapitalReference(prisma, { reference: data.ref, vendorId, divisionIds, facilityId })",
      "  await prisma.pendingContract.create({ data: { tieInContractId: data.ref } })",
      "}",
    ].join("\n")
    expect(scanTieInLinkWrites("x.ts", pending).map((h) => h.line)).toEqual([3])
    const shadowed = [
      "async function make(data: Input) {",
      "  await assertTieInCapitalLinkForFacility(prisma, { targetContractId: data.a, facilityId, vendorId })",
      "  const tieInCapitalContractId = data.b",
      "  await prisma.contract.create({ data: { tieInCapitalContractId } })",
      "}",
    ].join("\n")
    expect(scanTieInLinkWrites("x.ts", shadowed).map((h) => h.line)).toEqual([4])
  })

  it("accepts the checked result, the checked input, or a clear", () => {
    const tied = [
      "async function edit(data: Input) {",
      "  let next: string | null | undefined",
      "  if (data.link) {",
      "    next = await assertTieInCapitalLinkForFacility(prisma, {",
      "      targetContractId: data.link,",
      "      facilityId,",
      "    })",
      "  } else {",
      "    next = null",
      "  }",
      "  const tieInCapitalContractId = data.raw",
      "    ? await assertTieInCapitalLinkForFacility(prisma, { targetContractId: data.raw })",
      "    : null",
      "  updateData.tieInCapitalContractId = next",
      "  await tx.contract.update({ where: { id }, data: { tieInCapitalContractId: data.link } })",
      "  await tx.contract.create({ data: { ...(tieInCapitalContractId != null && { tieInCapitalContractId }) } })",
      "  await tx.contract.update({ where: { id }, data: { tieInCapitalContractId: next ?? null } })",
      "}",
    ].join("\n")
    expect(scanTieInLinkWrites("x.ts", tied)).toEqual([])
    const multilineCondition = [
      "async function approve(pending: Row) {",
      "  const tieInCapitalContractId =",
      "    pending.tieInContractId != null && facilityId",
      "      ? await assertTieInCapitalLinkForFacility(prisma, { targetContractId: pending.tieInContractId })",
      "      : null",
      "  await tx.contract.create({ data: { tieInCapitalContractId } })",
      "}",
    ].join("\n")
    expect(scanTieInLinkWrites("x.ts", multilineCondition)).toEqual([])
  })

  it.each([
    "a patch built in a helper imported from another file",
    "a same-file helper patch whose caller runs the check: the helper's value is not tied to the checked one",
    "a value that mixes the checked result with another source in one expression (`cond ? await assert(...) : data.other`)",
    "a value that spans several lines after the key, or is reassigned between the check and the write",
    "a method of a class whose other method runs the check (a class body is one statement)",
    "raw SQL in a function that runs the check: the SQL value is not tied to the checked one",
    "a key name assembled at run time (`data[field]`, a spread of an untyped record)",
    "raw SQL whose table or column name is interpolated, or built outside a tagged template",
    "a write through Prisma's relation API on another model (`capitalContract: { connect }` has no relation today)",
  ])("not statically detectable, needs review: %s", (gap) => {
    expect(gap.length).toBeGreaterThan(0)
  })
})
