import { describe, expect, it } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"

const FORM = join(
  import.meta.dirname,
  "..",
  "login-form.tsx",
)

describe("login form pre-hydration safety", () => {
  const src = readFileSync(FORM, "utf8")
  const code = src
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .split("\n")
    .filter((l) => !l.trim().startsWith("//"))
    .join("\n")

  it("tracks hydration", () => {
    expect(
      /const hydrated = useSyncExternalStore\(\s*subscribeToNothing,\s*\(\) => true,\s*\(\) => false,?\s*\)/.test(src),
      "the form no longer tracks hydration",
    ).toBe(true)
  })

  it("keeps the submit button disabled until hydrated", () => {
    const button = src.match(/<Button type="submit"[\s\S]{0,200}?>/)
    expect(button, "submit button not found").toBeTruthy()
    expect(
      /disabled=\{!hydrated \|\| isPending\}/.test(button![0]),
      `Sign in must be disabled until hydration. Without it a pre-hydration click native-POSTs to /login, which returns the login page with an empty form — the 'click Sign in twice' bug.`,
    ).toBe(true)
  })

  it("still posts credentials in the body, not the query string", () => {
    expect(
      /method="post"/.test(src),
      `method="post" removed — a pre-hydration submit would put the password in the query string, and thus in access logs and history.`,
    ).toBe(true)
  })

  it("navigates hard after sign-in rather than router.push + refresh", () => {
    expect(code).toContain("window.location.assign(destination)")
    expect(
      /router\.push\(|router\.refresh\(/.test(code),
      "router.push/refresh reintroduced on the sign-in success path",
    ).toBe(false)
  })

  it("only follows same-origin callbackUrl paths", () => {
    expect(src).toContain("safeDestination")
    expect(src).toContain('startsWith("//")')
  })
})
