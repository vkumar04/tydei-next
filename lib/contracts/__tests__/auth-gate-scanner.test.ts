import { describe, it, expect } from "vitest"
import { promises as fs } from "fs"
import path from "path"

const REPO_ROOT = path.resolve(__dirname, "../../..")

type Gate = {
  pathPrefix: string
  requiredPatterns: string[]
}

const GATES: Gate[] = [
  {
    pathPrefix: "app/dashboard",
    requiredPatterns: ["requireFacility", "requireAdmin"],
  },
  {
    pathPrefix: "app/vendor",
    requiredPatterns: ["requireVendor", "requireAdmin"],
  },
  {
    pathPrefix: "app/admin",
    requiredPatterns: ["requireAdmin"],
  },
]

const ALLOWLIST = new Set<string>([
  "app/dashboard/reports/price-discrepancy/page.tsx",
])

async function walk(dir: string, out: string[] = []): Promise<string[]> {
  let entries: { name: string; isDirectory: () => boolean; isFile: () => boolean }[]
  try {
    entries = (await fs.readdir(dir, { withFileTypes: true })) as unknown as typeof entries
  } catch {
    return out
  }
  for (const entry of entries) {
    if (
      entry.name === "node_modules" ||
      entry.name === ".next" ||
      entry.name === ".claude" ||
      entry.name === ".worktrees"
    )
      continue
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) await walk(full, out)
    else if (
      entry.isFile() &&
      (entry.name === "page.tsx" || entry.name === "page.ts")
    )
      out.push(full)
  }
  return out
}

describe("auth-gate scanner (Charles 2026-04-25)", () => {
  it("every page.tsx in a role-namespaced route calls the matching guard", async () => {
    const violations: Array<{ file: string; gate: Gate }> = []
    for (const gate of GATES) {
      const root = path.join(REPO_ROOT, gate.pathPrefix)
      const pages = await walk(root)
      for (const page of pages) {
        const rel = path.relative(REPO_ROOT, page)
        if (ALLOWLIST.has(rel)) continue
        const text = await fs.readFile(page, "utf-8")
        const matches = gate.requiredPatterns.some((p) => text.includes(p))
        if (matches) continue
        const dir = path.dirname(page)
        let siblingHasGuard = false
        try {
          const siblings = await fs.readdir(dir)
          for (const sib of siblings) {
            if (sib === path.basename(page)) continue
            if (!sib.endsWith(".tsx") && !sib.endsWith(".ts")) continue
            const sibText = await fs.readFile(path.join(dir, sib), "utf-8")
            if (gate.requiredPatterns.some((p) => sibText.includes(p))) {
              siblingHasGuard = true
              break
            }
          }
        } catch {
        }
        if (!siblingHasGuard) violations.push({ file: rel, gate })
      }
    }
    if (violations.length > 0) {
      const formatted = violations
        .map(
          (v) =>
            `  ${v.file}\n    → must call one of: ${v.gate.requiredPatterns.join(", ")}`,
        )
        .join("\n\n")
      throw new Error(
        `\n${violations.length} role-namespaced page(s) skip the auth gate:\n\n${formatted}\n\nAdd \`await requireFacility()\` / \`requireVendor()\` / \`requireAdmin()\` to the page (or the client component it imports). Allowlist in this test file with a reason if the route is public by design.\n`,
      )
    }
    expect(violations).toEqual([])
  })
})
