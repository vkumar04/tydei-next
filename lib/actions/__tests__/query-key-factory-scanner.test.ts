import { describe, expect, it } from "vitest"
import { readdirSync, readFileSync, statSync } from "node:fs"
import { join, relative } from "node:path"

const ROOT = join(import.meta.dirname, "..", "..", "..")
const SCAN = [join(ROOT, "app"), join(ROOT, "components"), join(ROOT, "hooks")]
const SKIP = new Set(["__tests__", "node_modules", ".next", "generated"])

function stripComments(src: string): string {
  const blank = (m: string) => m.replace(/[^\n]/g, " ")
  return src
    .replace(/\/\*[\s\S]*?\*\//g, blank)
    .replace(/(^|[^:"'`\\])\/\/[^\n]*/g, (m, lead: string) => lead + blank(m.slice(lead.length)))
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

function findInlineQueryKeys(src: string): number[] {
  const code = stripComments(src)
  const hits: number[] = []
  const re = /\bqueryKey\s*:\s*\[/g
  let m: RegExpExecArray | null
  while ((m = re.exec(code)) !== null) {
    const rest = code.slice(m.index + m[0].length).trimStart()
    if (rest.startsWith("...queryKeys.")) continue
    hits.push(code.slice(0, m.index).split("\n").length)
  }
  return hits
}

describe("query keys come from lib/query-keys.ts", () => {
  it("detector flags literals and allows factory keys and spreads", () => {
    expect(findInlineQueryKeys(`useQuery({ queryKey: ["x", id] })`)).toEqual([1])
    expect(findInlineQueryKeys(`useQuery({\n  queryKey: [\n    "x",\n  ] as const,\n})`)).toEqual([2])
    expect(findInlineQueryKeys(`qc.invalidateQueries({ queryKey: ["x"] })`)).toEqual([1])
    expect(findInlineQueryKeys(`useQuery({ queryKey: queryKeys.cases.all })`)).toEqual([])
    expect(
      findInlineQueryKeys(`useQuery({ queryKey: [...queryKeys.cases.all, "extra"] as const })`),
    ).toEqual([])
    expect(
      findInlineQueryKeys(`useQuery({\n  queryKey: [\n    ...queryKeys.cases.all,\n    "extra",\n  ],\n})`),
    ).toEqual([])
    expect(findInlineQueryKeys(`const k = 1 // queryKey: ["x"]`)).toEqual([])
  })

  it("no inline queryKey array literals in app/, components/, hooks/", () => {
    const offenders: string[] = []
    for (const dir of SCAN) {
      for (const file of walk(dir)) {
        const src = readFileSync(file, "utf8")
        if (!src.includes("queryKey")) continue
        for (const line of findInlineQueryKeys(src)) {
          offenders.push(`${relative(ROOT, file)}:${line}`)
        }
      }
    }
    expect(offenders, `inline queryKey literals:\n${offenders.join("\n")}`).toEqual([])
  })
})
