import { describe, it, expect } from "vitest"
import { readFileSync, readdirSync, statSync } from "node:fs"
import { join } from "node:path"

const repoRoot = join(__dirname, "..", "..", "..", "..")

const engineDir = join(repoRoot, "lib", "rebates", "engine")
const actionsTestDirs = [
  join(repoRoot, "lib", "actions", "__tests__"),
  join(repoRoot, "lib", "actions", "contracts", "__tests__"),
]

function concatDir(dir: string): string {
  let out = ""
  try {
    const entries = readdirSync(dir)
    for (const name of entries) {
      const full = join(dir, name)
      const s = statSync(full)
      if (s.isFile() && name.endsWith(".ts")) {
        out += readFileSync(full, "utf8") + "\n"
      }
    }
  } catch {
  }
  return out
}

function collectEngineFunctions(): string[] {
  const names = new Set<string>()
  let entries: string[] = []
  try {
    entries = readdirSync(engineDir)
  } catch {
    entries = []
  }
  for (const name of entries) {
    if (!name.endsWith(".ts")) continue
    if (name === "index.ts") continue
    if (name === "types.ts") continue
    const full = join(engineDir, name)
    try {
      const src = readFileSync(full, "utf8")
      const re = /export\s+function\s+(\w+)\s*\(/g
      let m: RegExpExecArray | null
      while ((m = re.exec(src)) !== null) {
        const fnName = m[1]!
        if (fnName === "zeroResult") continue
        names.add(fnName)
      }
    } catch {
    }
  }
  return Array.from(names).sort()
}

const engineFunctions = collectEngineFunctions()

describe("parity: engine-wiring catalog", () => {
  it("discovers at least one engine function (self-check)", () => {
    expect(engineFunctions.length).toBeGreaterThan(0)
  })

  const actionTestSrc = actionsTestDirs.map(concatDir).join("\n")

  for (const fn of engineFunctions) {
    it(`has wiring coverage for \`${fn}\``, () => {
      const appears = actionTestSrc.includes(fn)
      if (!appears) {
        throw new Error(
          [
            `Engine function \`${fn}\` has no wiring test.`,
            `Searched: ${actionsTestDirs.join(", ")}.`,
            `At least one action test must reference the name — either`,
            `by importing it for assertion, or by naming it in a comment`,
            `that documents the server-action path that reaches it.`,
            `See lib/contracts/__tests__/parity/engine-wiring-parity.test.ts`,
            `for the rationale.`,
          ].join(" "),
        )
      }
      expect(appears).toBe(true)
    })
  }
})
