import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { tenantIsUsable } from "@/lib/auth/tenant-access"
import { isLoginReason, loginPathFor, loginReasonMessage } from "@/lib/auth/login-reason"

const ROOT = join(import.meta.dirname, "..", "..", "..")

function functionBody(src: string, name: string): string {
  const start = src.indexOf(`function ${name}(`)
  if (start < 0) return ""
  const open = src.indexOf("{", src.indexOf(")", start))
  let depth = 0
  for (let i = open; i < src.length; i++) {
    if (src[i] === "{") depth++
    else if (src[i] === "}") {
      depth--
      if (depth === 0) return src.slice(open, i + 1)
    }
  }
  return ""
}

describe("tenantIsUsable", () => {
  it("allows an active facility or vendor", () => {
    expect(tenantIsUsable("facility", { facility: { status: "active" }, vendor: null })).toBe(true)
    expect(tenantIsUsable("vendor", { facility: null, vendor: { status: "active" } })).toBe(true)
  })

  it.each(["inactive", "pending", "billing_suspended"])("denies a %s tenant", (status) => {
    expect(tenantIsUsable("facility", { facility: { status }, vendor: null })).toBe(false)
    expect(tenantIsUsable("vendor", { facility: null, vendor: { status } })).toBe(false)
  })

  it("exempts platform admins", () => {
    expect(tenantIsUsable("admin", { facility: { status: "inactive" }, vendor: null })).toBe(true)
  })

  it("keeps today's behaviour for users with no membership or an unlinked org", () => {
    expect(tenantIsUsable("facility", null)).toBe(true)
    expect(tenantIsUsable("vendor", undefined)).toBe(true)
    expect(tenantIsUsable("facility", { facility: null, vendor: null })).toBe(true)
  })
})

describe("login reasons", () => {
  it("builds fixed same-origin login paths", () => {
    expect(loginPathFor("tenant_inactive")).toBe("/login?reason=tenant_inactive")
    expect(loginPathFor("deactivated")).toBe("/login?reason=deactivated")
  })

  it("maps known reasons to a fixed message and ignores anything else", () => {
    expect(loginReasonMessage("tenant_inactive")).toBe(
      "Your organization's access is paused — contact your administrator.",
    )
    expect(loginReasonMessage("deactivated")).toMatch(/deactivated/)
    expect(loginReasonMessage("https://evil.example")).toBeNull()
    expect(loginReasonMessage("<script>")).toBeNull()
    expect(loginReasonMessage(null)).toBeNull()
    expect(isLoginReason("constructor")).toBe(false)
  })
})

describe("the tenant gate lives in the two session chokepoints", () => {
  it("resolvePrincipal applies tenantIsUsable and getPrincipal delegates to it", () => {
    const src = readFileSync(join(ROOT, "lib/auth/principal.ts"), "utf8")
    expect(functionBody(src, "resolvePrincipal")).toMatch(/\btenantIsUsable\s*\(/)
    expect(functionBody(src, "getPrincipal")).toMatch(/\bresolvePrincipal\s*\(/)
  })

  it("getActiveSession applies tenantIsUsable", () => {
    const src = readFileSync(join(ROOT, "lib/auth/active-session.ts"), "utf8")
    expect(functionBody(src, "getActiveSession")).toMatch(/\btenantIsUsable\s*\(/)
  })

  it("requireAuth, requireFacility and requireVendor resolve through resolvePrincipal", () => {
    const src = readFileSync(join(ROOT, "lib/actions/auth.ts"), "utf8")
    expect(functionBody(src, "loadPrincipal")).toMatch(/\bresolvePrincipal\s*\(/)
    expect(functionBody(src, "requireAuth")).toMatch(/\bloadPrincipal\s*\(/)
    expect(functionBody(src, "requirePrincipal")).toMatch(/\bloadPrincipal\s*\(/)
    expect(functionBody(src, "requireFacility")).toMatch(/\brequirePrincipal\s*\(/)
    expect(functionBody(src, "requireVendor")).toMatch(/\brequirePrincipal\s*\(/)
  })
})
