import { afterEach, describe, expect, it, vi } from "vitest"
import { denyCrossOrigin, denyUnlessJson } from "../request-guards"

function req(headers: Record<string, string>, url = "http://internal:8080/api/import-cog") {
  return new Request(url, { method: "POST", headers })
}

afterEach(() => vi.unstubAllEnvs())

describe("denyCrossOrigin", () => {
  it("allows requests without an Origin header", () => {
    expect(denyCrossOrigin(req({}))).toBeNull()
  })

  it("allows a same-host browser request", () => {
    expect(denyCrossOrigin(req({ origin: "https://tydei.com", host: "tydei.com" }))).toBeNull()
  })

  it("allows the configured public site when the proxy rewrites Host", () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://tydei.com")
    expect(denyCrossOrigin(req({ origin: "https://tydei.com", host: "internal:8080" }))).toBeNull()
  })

  it("rejects a foreign origin", async () => {
    const res = denyCrossOrigin(req({ origin: "https://evil.example", host: "tydei.com" }))
    expect(res?.status).toBe(403)
  })
})

describe("denyUnlessJson", () => {
  it("accepts application/json with a charset", () => {
    expect(denyUnlessJson(req({ "content-type": "application/json; charset=utf-8" }))).toBeNull()
  })

  it("rejects form posts", () => {
    expect(denyUnlessJson(req({ "content-type": "text/plain" }))?.status).toBe(415)
  })
})
