import { readFileSync, existsSync } from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"

const ROOT = path.resolve(__dirname, "../../..")

function resolveImport(from: string, spec: string): string | null {
  const base = spec.startsWith("@/")
    ? path.join(ROOT, spec.slice(2))
    : spec.startsWith(".")
      ? path.resolve(path.dirname(from), spec)
      : null
  if (!base) return null
  for (const candidate of [`${base}.ts`, `${base}.tsx`, path.join(base, "index.ts")]) {
    if (existsSync(candidate)) return candidate
  }
  return null
}

function runtimeImports(file: string): string[] {
  const src = readFileSync(file, "utf8")
  const out: string[] = []
  for (const m of src.matchAll(/^import\s+(type\s+)?[^"']*from\s+["']([^"']+)["']/gm)) {
    if (m[1]) continue
    out.push(m[2]!)
  }
  return out
}

describe("client what-if helpers", () => {
  it("import nothing server-only, so the optimizer client can bundle them", () => {
    const entry = path.join(ROOT, "lib/rebate-optimizer/what-if.ts")
    const seen = new Set<string>()
    const offenders: string[] = []
    const stack = [entry]
    while (stack.length > 0) {
      const file = stack.pop()!
      if (seen.has(file)) continue
      seen.add(file)
      const src = readFileSync(file, "utf8")
      if (/^["']use server["']/m.test(src)) offenders.push(`${file}: use server`)
      for (const spec of runtimeImports(file)) {
        if (spec === "@/lib/db" || spec === "server-only" || spec.startsWith("node:") || spec.includes("generated/prisma")) {
          offenders.push(`${path.relative(ROOT, file)} -> ${spec}`)
          continue
        }
        const resolved = resolveImport(file, spec)
        if (resolved) stack.push(resolved)
      }
    }
    expect(offenders).toEqual([])
    expect(seen.size).toBeGreaterThan(1)
  })
})
