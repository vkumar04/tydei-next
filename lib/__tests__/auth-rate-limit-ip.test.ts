import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { getIPFromHeader } from "@better-auth/core/utils/ip"

const REAL_IP = "173.92.72.77"
const EDGE_IP = "152.233.30.102"

describe("client IP resolution behind Railway's proxy", () => {
  it("resolves the client from the x-real-ip header alone", () => {
    expect(getIPFromHeader(REAL_IP, {})).toBe(REAL_IP)
  })

  it("REGRESSION: the real x-forwarded-for chain yields NO ip by default", () => {
    expect(getIPFromHeader(`${REAL_IP}, ${EDGE_IP}`, {})).toBeNull()
  })

  it("a guessed trusted-proxy CIDR resolves the EDGE, not the client", () => {
    expect(
      getIPFromHeader(`${REAL_IP}, ${EDGE_IP}`, {
        trustedProxies: ["100.0.0.0/8"],
      }),
    ).toBe(EDGE_IP)
  })

  it("normalizes IPv6 to its /64 subnet", () => {
    expect(getIPFromHeader("2001:db8::1", {})).toBe(
      "2001:0db8:0000:0000:0000:0000:0000:0000",
    )
  })

  it("auth-server resolves from x-real-ip and not a guessed proxy range", () => {
    const source = readFileSync(
      join(process.cwd(), "lib/auth-server.ts"),
      "utf8",
    )
    const code = source
      .split("\n")
      .filter((l) => !l.trim().startsWith("//"))
      .join("\n")

    expect(
      code,
      "advanced.ipAddress.ipAddressHeaders must stay configured — without it the rate limiter buckets every user together",
    ).toMatch(/ipAddressHeaders:\s*\[\s*"x-real-ip"\s*\]/)

    expect(
      code,
      "do not switch to trustedProxies — Railway's edge hop is not in the CIDR their docs cite, so it would resolve the edge as the client",
    ).not.toMatch(/trustedProxies/)
  })
})
