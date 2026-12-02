import { describe, expect, it } from "vitest"
import { readdirSync, readFileSync, statSync } from "node:fs"
import { join, relative } from "node:path"

const ROOT = join(import.meta.dirname, "..", "..", "..")
const SCAN = [join(ROOT, "lib"), join(ROOT, "app")]
const SKIP = new Set(["generated", "__tests__", "node_modules", ".next"])

const GUARDS =
  /\b(requireFacility|requireVendor|requireAdmin|requireRole|requireAuth|requireCan|requireCanMutate)\s*\(/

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

function tryCatchPairs(src: string): {
  tryBody: string
  catchBody: string
  catchStart: number
  catchEnd: number
  line: number
}[] {
  const out: {
    tryBody: string
    catchBody: string
    catchStart: number
    catchEnd: number
    line: number
  }[] = []
  const re = /\btry\s*\{/g
  let m: RegExpExecArray | null
  while ((m = re.exec(src))) {
    let depth = 1
    let i = m.index + m[0].length
    const tryStart = i
    while (i < src.length && depth > 0) {
      if (src[i] === "{") depth++
      else if (src[i] === "}") depth--
      i++
    }
    const tryBody = src.slice(tryStart, i - 1)

    const rest = src.slice(i)
    const cm = /^\s*catch\s*(?:\([^)]*\))?\s*\{/.exec(rest)
    if (!cm) continue
    let d2 = 1
    let j = i + cm[0].length
    const catchStart = j
    while (j < src.length && d2 > 0) {
      if (src[j] === "{") d2++
      else if (src[j] === "}") d2--
      j++
    }
    out.push({
      tryBody,
      catchBody: src.slice(catchStart, j - 1),
      catchStart,
      catchEnd: j - 1,
      line: src.slice(0, m.index).split("\n").length,
    })
  }
  return out
}

describe("redirect() is never swallowed by a catch", () => {
  it("no try/catch around a requireX() guard discards NEXT_REDIRECT", () => {
    const offenders: string[] = []

    for (const dir of SCAN) {
      for (const file of walk(dir)) {
        const raw = readFileSync(file, "utf8")
        const src = stripComments(raw)
        if (!GUARDS.test(src) || !src.includes("catch")) continue

        for (const {
          tryBody,
          catchBody,
          catchStart,
          catchEnd,
          line,
        } of tryCatchPairs(src)) {
          if (!GUARDS.test(tryBody)) continue

          const rethrowsOriginal = /throw\s+(err|error|e)\b\s*;?/.test(catchBody)
          const usesRethrowHelper = /unstable_rethrow\s*\(/.test(catchBody)
          const skipped = /redirect-swallow-skip/.test(
            raw.slice(catchStart, catchEnd),
          )
          if (rethrowsOriginal || usesRethrowHelper || skipped) continue

          offenders.push(`${relative(ROOT, file)}:${line}`)
        }
      }
    }

    expect(
      offenders,
      `These catch blocks sit around a requireX() guard and neither re-throw the original error nor call unstable_rethrow(err) first, so they swallow redirect()'s NEXT_REDIRECT and turn an intended navigation into a silent wrong result.\nOffenders:\n${offenders.join("\n")}`,
    ).toEqual([])
  })
})
