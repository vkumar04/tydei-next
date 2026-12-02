import { describe, expect, it } from "vitest"
import { readdirSync, readFileSync, statSync } from "node:fs"
import { join, relative } from "node:path"

const ROOT = join(import.meta.dirname, "..", "..", "..")
const SCAN = [join(ROOT, "lib"), join(ROOT, "app"), join(ROOT, "components")]
const SKIP = new Set(["generated", "__tests__", "node_modules", ".next"])
const HELPER = join(ROOT, "lib", "db", "insensitive-equals.ts")

const INSENSITIVE = /\bmode\s*:\s*(["'`])insensitive\1|QueryMode\.insensitive/g
const PATTERN_OPERATOR = /\b(equals|contains|startsWith|endsWith)\s*:/
const CASE_SENSITIVE_PATTERN = /\b(contains|startsWith|endsWith)\s*:\s*([^\s])/g

function stripComments(src: string): string {
  const blank = (m: string) => m.replace(/[^\n]/g, " ")
  return src
    .replace(/\/\*[\s\S]*?\*\//g, blank)
    .replace(/\/\/[^\n]*/g, blank)
}

function* walk(dir: string): Generator<string> {
  let entries: string[]
  try {
    entries = readdirSync(dir)
  } catch {
    return
  }
  for (const entry of entries) {
    if (SKIP.has(entry)) continue
    const full = join(dir, entry)
    if (statSync(full).isDirectory()) yield* walk(full)
    else if (full.endsWith(".ts") || full.endsWith(".tsx")) yield full
  }
}

function enclosingObject(src: string, index: number): string {
  let depth = 0
  let start = index
  while (start > 0) {
    start--
    if (src[start] === "}") depth++
    else if (src[start] === "{") {
      if (depth === 0) break
      depth--
    }
  }
  depth = 0
  let end = index
  while (end < src.length) {
    if (src[end] === "{") depth++
    else if (src[end] === "}") {
      if (depth === 0) break
      depth--
    }
    end++
  }
  return src.slice(start, end + 1)
}

function findUnescapedInsensitiveFilters(src: string): number[] {
  const clean = stripComments(src)
  const lines: number[] = []
  for (const m of clean.matchAll(INSENSITIVE)) {
    const index = m.index ?? 0
    if (PATTERN_OPERATOR.test(enclosingObject(clean, index))) {
      lines.push(clean.slice(0, index).split("\n").length)
    }
  }
  return lines
}

function isLiteralStart(src: string, valueIndex: number): boolean {
  const ch = src[valueIndex]
  if (ch === "[") return true
  if (ch === '"' || ch === "'") return true
  if (ch === "`") {
    const close = src.indexOf("`", valueIndex + 1)
    return close > 0 && !src.slice(valueIndex, close).includes("${")
  }
  return false
}

function findUnescapedCaseSensitiveFilters(src: string): number[] {
  const clean = stripComments(src)
  const lines: number[] = []
  for (const m of clean.matchAll(CASE_SENSITIVE_PATTERN)) {
    const index = m.index ?? 0
    const valueIndex = index + m[0].length - 1
    if (isLiteralStart(clean, valueIndex)) continue
    lines.push(clean.slice(0, index).split("\n").length)
  }
  return lines
}

describe("insensitive equals/contains scanner", () => {
  it("flags a raw insensitive equals or contains filter", () => {
    expect(
      findUnescapedInsensitiveFilters(
        `const w = { name: { equals: name, mode: "insensitive" } }`,
      ),
    ).toEqual([1])
    expect(
      findUnescapedInsensitiveFilters(
        `const w = {\n  name: {\n    contains: q,\n    mode: "insensitive" as const,\n  },\n}`,
      ),
    ).toEqual([4])
  })

  it("flags a case-sensitive pattern filter with a non-literal value", () => {
    expect(
      findUnescapedCaseSensitiveFilters(`const w = { notes: { startsWith: prefix } }`),
    ).toEqual([1])
    expect(
      findUnescapedCaseSensitiveFilters(`const w = { name: { contains: \`\${q}%\` } }`),
    ).toEqual([1])
  })

  it("allows literal pattern values and non-Prisma alias arrays", () => {
    expect(
      findUnescapedCaseSensitiveFilters(
        `const a = { notes: { startsWith: "[auto]" } }\nconst b = { contains: ["price", "qty"] }`,
      ),
    ).toEqual([])
  })

  it("allows insensitive in-list filters, which Prisma renders as LOWER() IN", () => {
    expect(
      findUnescapedInsensitiveFilters(
        `const w = { sku: { in: variants, mode: "insensitive" } }`,
      ),
    ).toEqual([])
  })

  it("no Prisma pattern filter bypasses lib/db/insensitive-equals", () => {
    const offenders: string[] = []
    for (const dir of SCAN) {
      for (const file of walk(dir)) {
        if (file === HELPER) continue
        const src = readFileSync(file, "utf8")
        for (const line of findUnescapedInsensitiveFilters(src)) {
          offenders.push(
            `${relative(ROOT, file)}:${line} use insensitiveEquals / insensitiveContains / insensitiveStartsWith from @/lib/db/insensitive-equals`,
          )
        }
        for (const line of findUnescapedCaseSensitiveFilters(src)) {
          offenders.push(
            `${relative(ROOT, file)}:${line} use escapedContains / escapedStartsWith / escapedEndsWith from @/lib/db/insensitive-equals`,
          )
        }
      }
    }
    expect(offenders).toEqual([])
  })
})
