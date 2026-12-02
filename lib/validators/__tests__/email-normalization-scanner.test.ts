import { describe, expect, it } from "vitest"
import { readdirSync, readFileSync, statSync } from "node:fs"
import { join, relative } from "node:path"

import {
  emailListSchema,
  emailSchema,
  normalizeEmail,
  optionalEmailSchema,
} from "@/lib/validators/email"

const ROOT = join(import.meta.dirname, "..", "..", "..")
const VALIDATORS = join(ROOT, "lib", "validators")
const CANONICAL = join(VALIDATORS, "email.ts")

function* walk(dir: string): Generator<string> {
  for (const entry of readdirSync(dir)) {
    if (entry === "__tests__") continue
    const full = join(dir, entry)
    if (statSync(full).isDirectory()) yield* walk(full)
    else if (entry.endsWith(".ts")) yield full
  }
}

describe("email normalization", () => {
  it("no validator declares a raw z.email() outside the canonical module", () => {
    const offenders: string[] = []
    for (const file of walk(VALIDATORS)) {
      if (file === CANONICAL) continue
      const src = readFileSync(file, "utf8")
      src.split("\n").forEach((line, i) => {
        if (/z\.email\(|z\.string\(\)[\s\S]{0,40}?\.email\(/.test(line)) {
          offenders.push(`${relative(ROOT, file)}:${i + 1}: ${line.trim()}`)
        }
      })
    }
    expect(
      offenders,
      `Use emailSchema() / optionalEmailSchema() from lib/validators/email.ts.\nA raw z.email() stores the address as typed, and a mixed-case row is invisible to every better-auth lookup — including password reset, which fails silently.\nOffenders:\n${offenders.join("\n")}`,
    ).toEqual([])
  })

  it("normalizes case and surrounding whitespace", () => {
    expect(normalizeEmail("  Vick.Kumar19@Gmail.com  ")).toBe(
      "vick.kumar19@gmail.com",
    )
    expect(emailSchema().parse("  Vick.Kumar19@Gmail.com  ")).toBe(
      "vick.kumar19@gmail.com",
    )
  })

  it("trims BEFORE validating, so a pasted address with a space still passes", () => {
    expect(emailSchema().safeParse(" a@b.com ").success).toBe(true)
  })

  it("still rejects genuinely invalid addresses", () => {
    for (const bad of ["not-an-email", "a@", "@b.com", ""]) {
      expect(emailSchema().safeParse(bad).success, `${bad} should fail`).toBe(false)
    }
  })

  it("optional schema accepts empty string and undefined, normalizes the rest", () => {
    const s = optionalEmailSchema()
    expect(s.parse(undefined)).toBeUndefined()
    expect(s.parse("")).toBe("")
    expect(s.parse("  Foo@Bar.COM ")).toBe("foo@bar.com")
    expect(s.safeParse("nope").success).toBe(false)
  })

  it("list schema normalizes every recipient", () => {
    expect(emailListSchema().parse([" A@B.com", "C@D.COM "])).toEqual([
      "a@b.com",
      "c@d.com",
    ])
  })
})
