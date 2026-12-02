import { describe, expect, it } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"

const ROOT = join(import.meta.dirname, "..", "..", "..")

function majorMinorPatch(range: string): [number, number, number] {
  const cleaned = range.trim().replace(/^[\^~]|^>=\s*/, "")
  const [maj, min, patch] = cleaned.split(".")
  return [
    Number.parseInt(maj, 10),
    Number.parseInt(min ?? "0", 10),
    Number.parseInt(patch ?? "0", 10),
  ]
}

export interface PairingInput {
  typescriptRange: string
  nextRange: string
  nextConfigSource: string
}

export function checkTypeScriptPairing(input: PairingInput): string | null {
  const [tsMajor] = majorMinorPatch(input.typescriptRange)
  if (Number.isNaN(tsMajor) || tsMajor < 7) return null

  const [nextMajor, nextMinor, nextPatch] = majorMinorPatch(input.nextRange)
  const cliIsDefault = nextMajor > 16 || (nextMajor === 16 && nextMinor >= 3)
  const cliIsOptIn = nextMajor === 16 && nextMinor === 2 && nextPatch >= 12
  const flagOn = /useTypeScriptCli\s*:\s*true/.test(input.nextConfigSource)
  const flagOff = /useTypeScriptCli\s*:\s*false/.test(input.nextConfigSource)

  if (cliIsDefault && !flagOff) return null
  if (cliIsOptIn && flagOn) return null

  const reasons: string[] = []
  if (!cliIsDefault && !cliIsOptIn) {
    reasons.push(
      `next is pinned to "${input.nextRange}" but TypeScript 7 needs next >= 16.2.12 (CLI checker opt-in) or >= 16.3.0 (CLI checker default)`,
    )
  }
  if (cliIsOptIn && !flagOn) {
    reasons.push(
      "next 16.2.x needs `experimental: { useTypeScriptCli: true }` in next.config.ts",
    )
  }
  if (flagOff) {
    reasons.push(
      "next.config.ts sets `useTypeScriptCli: false`, which forces the removed JS compiler API",
    )
  }

  return [
    `typescript is pinned to "${input.typescriptRange}" (major ${tsMajor}), but:`,
    ...reasons.map((r) => `  - ${r}`),
    "",
    "TypeScript 7 removed the JS compiler API (typescript/lib/typescript.js)",
    "that Next.js needs. In this state `next build` dies with a SILENT",
    "SIGSEGV/SIGABRT and NO diagnostics — including on Railway, and even with",
    "typescript.ignoreBuildErrors: true. See vercel/next.js#95801.",
    "",
    "Fix: keep next >= 16.3.0 (the CLI checker is the default there) and do",
    "not set useTypeScriptCli: false, or revert typescript to ^6.x.",
  ].join("\n")
}

describe("typescript ↔ next version pairing", () => {
  it("the checked-in package.json + next.config.ts are a legal pairing", () => {
    const pkg = JSON.parse(
      readFileSync(join(ROOT, "package.json"), "utf8"),
    ) as {
      dependencies?: Record<string, string>
      devDependencies?: Record<string, string>
    }
    const typescriptRange = pkg.devDependencies?.typescript ?? ""
    const nextRange = pkg.dependencies?.next ?? ""

    expect(typescriptRange, "typescript missing from devDependencies").not.toBe(
      "",
    )
    expect(nextRange, "next missing from dependencies").not.toBe("")

    const failure = checkTypeScriptPairing({
      typescriptRange,
      nextRange,
      nextConfigSource: readFileSync(join(ROOT, "next.config.ts"), "utf8"),
    })

    expect(failure ?? "ok").toBe("ok")
  })

  it("flags TypeScript 7 on a pre-16.2.12 pin", () => {
    const failure = checkTypeScriptPairing({
      typescriptRange: "^7.0.2",
      nextRange: "^16.2.10",
      nextConfigSource: "export default {}",
    })
    expect(failure).toContain("needs next >= 16.2.12")
    expect(failure).toContain("SIGSEGV")
  })

  it("accepts TypeScript 7 on 16.2.12 — the backport boundary", () => {
    expect(
      checkTypeScriptPairing({
        typescriptRange: "^7.0.2",
        nextRange: "^16.2.12",
        nextConfigSource: "experimental: { useTypeScriptCli: true }",
      }),
    ).toBeNull()
  })

  it("still rejects 16.2.11, one patch below the backport", () => {
    const failure = checkTypeScriptPairing({
      typescriptRange: "^7.0.2",
      nextRange: "^16.2.11",
      nextConfigSource: "experimental: { useTypeScriptCli: true }",
    })
    expect(failure).toContain("needs next >= 16.2.12")
  })

  it("allows TypeScript 7 on next 16.3+ with no flag — the CLI checker is the default there", () => {
    expect(
      checkTypeScriptPairing({
        typescriptRange: "^7.0.2",
        nextRange: "^16.3.0",
        nextConfigSource: "export default { experimental: {} }",
      }),
    ).toBeNull()
  })

  it("rejects an explicit useTypeScriptCli: false under TypeScript 7", () => {
    const failure = checkTypeScriptPairing({
      typescriptRange: "^7.0.2",
      nextRange: "^16.4.2",
      nextConfigSource: "export default { experimental: { useTypeScriptCli: false } }",
    })
    expect(failure).toContain("useTypeScriptCli: false")
  })

  it("flags TypeScript 7 on next 16.2.12 when the CLI opt-in flag is missing", () => {
    const failure = checkTypeScriptPairing({
      typescriptRange: "^7.0.2",
      nextRange: "^16.2.12",
      nextConfigSource: "export default { experimental: {} }",
    })
    expect(failure).toContain("useTypeScriptCli: true")
  })

  it("allows TypeScript 7 once next >= 16.3 and the flag is set", () => {
    expect(
      checkTypeScriptPairing({
        typescriptRange: "^7.0.2",
        nextRange: "^16.3.0",
        nextConfigSource:
          "export default { experimental: { useTypeScriptCli: true } }",
      }),
    ).toBeNull()
  })

  it("allows TypeScript 6 regardless of the next version or flag", () => {
    expect(
      checkTypeScriptPairing({
        typescriptRange: "^6.0.3",
        nextRange: "^16.2.10",
        nextConfigSource: "export default {}",
      }),
    ).toBeNull()
  })
})
