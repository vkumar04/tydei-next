import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"

const REPO_ROOT = join(__dirname, "..", "..", "..")

function readFile(rel: string): string {
  return readFileSync(join(REPO_ROOT, rel), "utf8")
}

function readSchemaKeys(): string[] {
  const src = readFile("lib/validators/contracts.ts")
  const start = src.indexOf("const createContractBase = z.object({")
  if (start < 0) {
    throw new Error(
      "createContractBase declaration not found — schema-parity test needs updating",
    )
  }
  const after = src.slice(start)
  const open = after.indexOf("{")
  let depth = 1
  let i = open + 1
  for (; i < after.length && depth > 0; i++) {
    if (after[i] === "{") depth++
    else if (after[i] === "}") depth--
  }
  const body = after.slice(open + 1, i - 1)

  const keys: string[] = []
  let nest = 0
  let line = ""
  for (const ch of body) {
    if (ch === "{") nest++
    else if (ch === "}") nest--
    if (ch === "\n") {
      if (nest === 0) {
        const m = line.match(/^\s*([a-zA-Z_][a-zA-Z0-9_]*)\s*:\s*z\./)
        if (m) keys.push(m[1])
      }
      line = ""
    } else {
      line += ch
    }
  }
  if (nest === 0) {
    const m = line.match(/^\s*([a-zA-Z_][a-zA-Z0-9_]*)\s*:\s*z\./)
    if (m) keys.push(m[1])
  }
  return keys
}

describe("createContractBase ↔ updateContract action parity", () => {
  const ALLOWLIST_NOT_WRITTEN = new Set([
    "facilityIds",
    "additionalFacilityIds",
    "facilityId",
    "categoryIds",
    "idempotencyKey",
    "isMultiFacility",
    "isGrouped",
    "productCategoryId",
  ])

  it("every createContractBase field is referenced in updateContract", () => {
    const keys = readSchemaKeys()
    expect(keys.length).toBeGreaterThan(20)

    const actionSrc =
      readFile("lib/actions/contracts/create.ts") +
      readFile("lib/actions/contracts/update.ts")

    const missing: string[] = []
    for (const key of keys) {
      if (ALLOWLIST_NOT_WRITTEN.has(key)) continue
      const referenced =
        actionSrc.includes(`data.${key}`) ||
        actionSrc.includes(`updateData.${key}`) ||
        actionSrc.includes(`"${key}"`) ||
        new RegExp(`\\b${key}\\s*:`).test(actionSrc)
      if (!referenced) missing.push(key)
    }

    if (missing.length > 0) {
      throw new Error(
        `createContractBase has ${missing.length} field(s) NOT referenced in lib/actions/contracts/create.ts or update.ts:\n  ${missing.join(", ")}\n\nEither (a) wire the field through the create + update action paths, or (b) add it to ALLOWLIST_NOT_WRITTEN with a one-line comment explaining why it's intentionally out-of-band (e.g. join-table managed).`,
      )
    }
    expect(missing).toEqual([])
  })

  it("ALLOWLIST_NOT_WRITTEN entries still exist in the schema", () => {
    const keys = readSchemaKeys()
    const stale = [...ALLOWLIST_NOT_WRITTEN].filter((k) => !keys.includes(k))
    if (stale.length > 0) {
      throw new Error(
        `ALLOWLIST_NOT_WRITTEN has ${stale.length} stale entries (no longer in createContractBase): ${stale.join(", ")}. Remove them.`,
      )
    }
    expect(stale).toEqual([])
  })
})
