import { readFileSync, existsSync, readdirSync, statSync } from "node:fs"
import { builtinModules } from "node:module"
import path from "node:path"
import { describe, expect, it } from "vitest"

const ROOT = path.resolve(__dirname, "../../..")
const OPTIMIZER_COMPONENTS = path.join(ROOT, "components/facility/rebate-optimizer")
const CORE_ENTRIES = [
  "lib/rebate-optimizer/what-if.ts",
  "components/facility/rebate-optimizer/scenario-math.ts",
  "lib/contracts/term-tier-basis.ts",
]

interface SourceFs {
  read: (file: string) => string
  exists: (file: string) => boolean
}

const diskFs: SourceFs = {
  read: (file) => readFileSync(file, "utf8"),
  exists: (file) => existsSync(file) && statSync(file).isFile(),
}

const BUILTINS = new Set(builtinModules.filter((m) => !m.startsWith("_")))
const FORBIDDEN_EXACT = new Set([
  "server-only",
  "next/headers",
  "next/cache",
  "@prisma/client",
  "@/lib/db",
])

function forbiddenSpecifier(spec: string): boolean {
  if (FORBIDDEN_EXACT.has(spec)) return true
  if (spec.startsWith("node:")) return true
  if (spec.startsWith("@prisma/client/")) return true
  if (spec.includes("generated/prisma")) return true
  return BUILTINS.has(spec.split("/")[0]!)
}

function runtimeSpecifiers(src: string): string[] {
  const out: string[] = []
  const patterns: Array<{ re: RegExp; typeGroup: number | null; specGroup: number }> = [
    { re: /^\s*import\s+(type\s+)?[^"';]*?\sfrom\s*["']([^"']+)["']/gm, typeGroup: 1, specGroup: 2 },
    { re: /^\s*import\s*["']([^"']+)["']/gm, typeGroup: null, specGroup: 1 },
    { re: /^\s*export\s+(type\s+)?(?:\*|\{[^}]*\}|\*\s+as\s+\w+)\s*from\s*["']([^"']+)["']/gm, typeGroup: 1, specGroup: 2 },
    { re: /\bimport\s*\(\s*["'`]([^"'`]+)["'`]\s*\)/g, typeGroup: null, specGroup: 1 },
    { re: /\brequire\s*\(\s*["'`]([^"'`]+)["'`]\s*\)/g, typeGroup: null, specGroup: 1 },
  ]
  for (const { re, typeGroup, specGroup } of patterns) {
    for (const m of src.matchAll(re)) {
      if (typeGroup !== null && m[typeGroup]) continue
      out.push(m[specGroup]!)
    }
  }
  return out
}

function resolveImport(fs: SourceFs, from: string, spec: string): string | null {
  const base = spec.startsWith("@/")
    ? path.join(ROOT, spec.slice(2))
    : spec.startsWith(".")
      ? path.resolve(path.dirname(from), spec)
      : null
  if (!base) return null
  for (const candidate of [
    base,
    `${base}.ts`,
    `${base}.tsx`,
    path.join(base, "index.ts"),
    path.join(base, "index.tsx"),
  ]) {
    if (/\.(ts|tsx)$/.test(candidate) && fs.exists(candidate)) return candidate
  }
  return null
}

function isUseServer(src: string): boolean {
  return /^\s*["']use server["']/.test(src)
}

const CLIENT_BOUNDARY_DIRS = ["components", "hooks", "app"].map((d) => path.join(ROOT, d) + path.sep)

function isClientBoundaryFile(file: string): boolean {
  return CLIENT_BOUNDARY_DIRS.some((d) => file.startsWith(d))
}

function scanClientGraph(entries: readonly string[], fs: SourceFs = diskFs): {
  offenders: string[]
  seen: Set<string>
} {
  const seen = new Set<string>()
  const offenders: string[] = []
  const stack = entries.map((e) => ({ file: e, from: null as string | null }))
  while (stack.length > 0) {
    const { file, from } = stack.pop()!
    if (seen.has(file)) continue
    seen.add(file)
    const src = fs.read(file)
    const rel = path.relative(ROOT, file)
    if (isUseServer(src)) {
      if (from === null || !isClientBoundaryFile(from)) offenders.push(`${rel}: use server`)
      continue
    }
    for (const spec of runtimeSpecifiers(src)) {
      if (forbiddenSpecifier(spec)) {
        offenders.push(`${rel} -> ${spec}`)
        continue
      }
      const resolved = resolveImport(fs, file, spec)
      if (resolved) stack.push({ file: resolved, from: file })
    }
  }
  return { offenders, seen }
}

function walk(dir: string): string[] {
  const out: string[] = []
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name)
    if (statSync(full).isDirectory()) out.push(...walk(full))
    else if (/\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(full)
  }
  return out
}

function optimizerLibImports(): string[] {
  const out = new Set<string>()
  for (const file of walk(OPTIMIZER_COMPONENTS)) {
    for (const spec of runtimeSpecifiers(readFileSync(file, "utf8"))) {
      if (!spec.startsWith("@/lib/")) continue
      const resolved = resolveImport(diskFs, file, spec)
      if (resolved && !isUseServer(readFileSync(resolved, "utf8"))) out.add(resolved)
    }
  }
  return [...out].sort()
}

function virtualFs(files: Record<string, string>): SourceFs {
  const abs = new Map(Object.entries(files).map(([k, v]) => [path.join(ROOT, k), v]))
  return {
    read: (file) => {
      const src = abs.get(file)
      if (src === undefined) throw new Error(`missing fixture ${file}`)
      return src
    },
    exists: (file) => abs.has(file),
  }
}

describe("client what-if helpers", () => {
  it("import nothing server-only, so the optimizer client can bundle them", () => {
    const entries = CORE_ENTRIES.map((e) => path.join(ROOT, e))
    expect(entries.filter((e) => !existsSync(e))).toEqual([])
    const { offenders, seen } = scanClientGraph(entries)
    expect(offenders).toEqual([])
    expect(seen.size).toBeGreaterThan(entries.length)
  })

  it("covers every lib module an optimizer client component imports", () => {
    const libEntries = optimizerLibImports()
    const rel = libEntries.map((f) => path.relative(ROOT, f))
    expect(rel).toContain("lib/rebate-optimizer/what-if.ts")
    expect(rel).toContain("lib/rebate-optimizer/projection-total.ts")
    expect(rel).toContain("lib/rebate-optimizer/rank-opportunities.ts")
    const { offenders } = scanClientGraph(libEntries)
    expect(offenders).toEqual([])
  })

  it("scans the optimizer client components themselves", () => {
    const { offenders } = scanClientGraph(walk(OPTIMIZER_COMPONENTS))
    expect(offenders).toEqual([])
  })
})

describe("client-safe scanner fixtures", () => {
  const entry = "lib/fixture/entry.ts"
  const scan = (files: Record<string, string>) =>
    scanClientGraph([path.join(ROOT, entry)], virtualFs(files)).offenders

  it.each([
    ["bare server-only import", `import "server-only"\nexport const x = 1\n`, "server-only"],
    ["re-export from the db", `export { prisma } from "@/lib/db"\n`, "@/lib/db"],
    ["star re-export from prisma client", `export * from "@prisma/client"\n`, "@prisma/client"],
    ["dynamic import of next/headers", `export async function f() {\n  return import("next/headers")\n}\n`, "next/headers"],
    ["require of fs", `const fs = require("fs")\nexport const x = fs\n`, "fs"],
    ["node: builtin", `import { readFileSync } from "node:fs"\nexport const x = readFileSync\n`, "node:fs"],
    ["bare builtin subpath", `import { join } from "path/posix"\nexport const x = join\n`, "path/posix"],
    ["next/cache", `import { revalidatePath } from "next/cache"\nexport const x = revalidatePath\n`, "next/cache"],
    ["generated prisma", `import { Prisma } from "@/lib/generated/prisma/client"\nexport const x = Prisma\n`, "@/lib/generated/prisma/client"],
    [
      "multi-line named import of the db",
      `import {\n  prisma,\n} from "@/lib/db"\nexport const x = prisma\n`,
      "@/lib/db",
    ],
  ])("flags %s", (_name, src, spec) => {
    expect(scan({ [entry]: src })).toEqual([`${entry} -> ${spec}`])
  })

  it("flags a server-only import two hops away", () => {
    expect(
      scan({
        [entry]: `import { a } from "./mid"\nexport const x = a\n`,
        "lib/fixture/mid.ts": `export { b as a } from "@/lib/fixture/leaf"\n`,
        "lib/fixture/leaf.ts": `import "server-only"\nexport const b = 1\n`,
      }),
    ).toEqual(["lib/fixture/leaf.ts -> server-only"])
  })

  it("flags a helper that reaches a use server module", () => {
    expect(
      scan({
        [entry]: `import { act } from "./act"\nexport const x = act\n`,
        "lib/fixture/act.ts": `"use server"\nexport async function act() {}\n`,
      }),
    ).toEqual(["lib/fixture/act.ts: use server"])
  })

  it("ignores type-only imports and re-exports", () => {
    expect(
      scan({
        [entry]: `import type { Prisma } from "@prisma/client"\nexport type { X } from "@/lib/db"\nexport const x = 1\n`,
      }),
    ).toEqual([])
  })
})
