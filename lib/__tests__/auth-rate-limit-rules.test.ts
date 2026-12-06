import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"

const source = readFileSync(join(process.cwd(), "lib/auth-server.ts"), "utf8")

function customRules(): Record<string, { window: number; max: number }> {
  const block = source.match(/customRules:\s*\{([\s\S]*?)\n\s*\},\n\s*\},/)
  if (!block) throw new Error("rateLimit.customRules block not found in lib/auth-server.ts")
  const rules: Record<string, { window: number; max: number }> = {}
  for (const m of block[1]!.matchAll(/"([^"]+)":\s*\{\s*window:\s*(\d+),\s*max:\s*(\d+)\s*\}/g)) {
    rules[m[1]!] = { window: Number(m[2]), max: Number(m[3]) }
  }
  return rules
}

describe("better-auth rate limit rules", () => {
  const rules = customRules()

  it("gives get-session its own generous per-IP limit so a shared NAT is not locked out", () => {
    expect(rules["/get-session"]).toEqual({ window: 60, max: 600 })
  })

  it("keeps the sign-in, sign-up and reset limits tight", () => {
    expect(rules["/sign-in/email"]).toEqual({ window: 60, max: 10 })
    expect(rules["/sign-up/email"]).toEqual({ window: 60, max: 5 })
    expect(rules["/reset-password"]).toEqual({ window: 60, max: 10 })
  })

  it("limits the password-reset request on the path better-auth actually serves", () => {
    const routes = readFileSync(
      join(process.cwd(), "node_modules/better-auth/dist/api/routes/password.mjs"),
      "utf8",
    )
    expect(routes).toContain('createAuthEndpoint("/request-password-reset"')
    expect(rules["/request-password-reset"]).toEqual({ window: 60, max: 5 })
    expect(rules["/forget-password"]).toBeUndefined()
  })

  it("keeps the global default and the x-real-ip resolution", () => {
    expect(source).toMatch(/rateLimit:\s*\{\s*enabled:\s*true,\s*window:\s*60,\s*max:\s*100,/)
    expect(source).toMatch(/ipAddressHeaders:\s*\[\s*"x-real-ip"\s*\]/)
  })
})
